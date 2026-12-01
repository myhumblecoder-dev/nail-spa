#!/bin/bash
# Runs the iOS tests the way CI does (AGENTS.md › Definition of done).
#
#   scripts/ios-test.sh unit           XCTest (NailSpaTests), no server needed; what CI runs
#   scripts/ios-test.sh ui [--reset]   XCUITest smoke flows against the local stack
#   NAILSPA_UI_PORT=3100 scripts/ios-test.sh ui   the same, with the server on 3100
#
# `ui` (architecture §14.8, ADR 0076):
#   1. Postgres: uses whatever already listens on localhost:5433 (the shared
#      Docker container), else `docker compose -p nail-spa up -d --wait db`.
#   2. Data: `pnpm db:push && pnpm db:seed`. The seed is idempotent and puts
#      every persona back, so this is a known state without wiping anything.
#      `--reset` runs `pnpm db:reset` (force-reset + seed) instead: Prisma
#      refuses that for an AI agent without a person's consent, so it is the
#      owner's option, not the default.
#      The database is DATABASE_URL from the environment or .env.local, as for
#      every pnpm db:* script; the seed refuses anything but localhost.
#   3. Server: starts `next dev` (DEV_AUTH=1, fake providers) on
#      NAILSPA_UI_PORT (default 3000) and stops it again on exit. If that port
#      is taken it stops before touching anything and says so: the server
#      there may be another checkout's, with another schema or database, so a
#      pass against it would prove nothing. It never stops a process it did
#      not start.
#   4. Runs NailSpaUITests; the tests launch the app with
#      `-APIBaseURL <that server>` (TEST_RUNNER_NAILSPA_API_BASE_URL).
set -euo pipefail

MODE="${1:-unit}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"

first_iphone() {
  # The first available iPhone, by UDID. A fixed device name breaks the day a
  # runner image (or a newer local Xcode) ships a runtime without that device.
  xcrun simctl list devices available | grep -m1 iPhone | grep -oE '[0-9A-F-]{36}' || true
}

generate() {
  (cd "$ROOT/ios" && xcodegen generate --quiet)
  UDID=$(first_iphone)
  if [ -z "$UDID" ]; then
    echo "No available iPhone simulator." >&2
    exit 1
  fi
  echo "Using simulator $UDID"
}

SERVER_PID=""
SERVER_LOG=""
stop_server() {
  if [ -n "$SERVER_PID" ]; then
    echo "Stopping the dev server we started (pid $SERVER_PID)"
    # Its own process group (set -m below), so next's worker goes with it.
    kill -TERM -- "-$SERVER_PID" 2>/dev/null || kill -TERM "$SERVER_PID" 2>/dev/null || true
    wait "$SERVER_PID" 2>/dev/null || true
    SERVER_PID=""
  fi
}

port_in_use() { lsof -nP -iTCP:"$1" -sTCP:LISTEN >/dev/null 2>&1; }

case "$MODE" in
  unit)
    generate
    # CODE_SIGNING_ALLOWED=NO: a simulator test needs no signing identity, and
    # requiring one would tie CI to provisioning secrets.
    cd "$ROOT/ios"
    xcodebuild test -project NailSpa.xcodeproj -scheme NailSpa \
      -destination "id=$UDID" -only-testing:NailSpaTests CODE_SIGNING_ALLOWED=NO
    ;;
  ui)
    RESET=0
    case "${2:-}" in
      "") ;;
      --reset) RESET=1 ;;
      *) echo "usage: scripts/ios-test.sh ui [--reset]" >&2; exit 64 ;;
    esac

    PORT="${NAILSPA_UI_PORT:-3000}"
    case "$PORT" in ''|*[!0-9]*) echo "NAILSPA_UI_PORT must be a port number, got \"$PORT\"." >&2; exit 64 ;; esac
    # Checked first, so a run that cannot start its server seeds nothing.
    if port_in_use "$PORT"; then
      echo "Port $PORT is already in use (another dev server?). Stop it, or pick a free port:" >&2
      echo "  NAILSPA_UI_PORT=$((PORT + 100)) scripts/ios-test.sh ui" >&2
      exit 1
    fi
    BASE_URL="http://localhost:$PORT"

    cd "$ROOT"
    if [ ! -f .env.local ] && [ -z "${DATABASE_URL:-}" ]; then
      echo "No .env.local: cp .env.example .env.local (docs/local-testing.md §1)." >&2
      exit 1
    fi
    [ -d node_modules ] || pnpm install --frozen-lockfile

    # 1. Postgres. Only started when nothing listens: `up` on a container
    # another checkout created could recreate it under someone else's tests.
    if ! port_in_use 5433; then
      docker compose -p nail-spa up -d --wait db
    fi

    # 2. Data.
    if [ "$RESET" = 1 ]; then
      pnpm db:reset
    else
      pnpm db:push
      pnpm db:seed
    fi

    # 3. Server.
    trap stop_server EXIT
    trap 'exit 130' INT TERM
    SERVER_LOG=$(mktemp -t nailspa-dev-server)
    echo "Starting next dev on $BASE_URL (log: $SERVER_LOG)"
    # set -m gives the server its own process group, so stop_server can end
    # it and its children without touching anything else.
    set -m
    DEV_AUTH=1 APP_URL="$BASE_URL" "$ROOT/node_modules/.bin/next" dev -p "$PORT" >"$SERVER_LOG" 2>&1 &
    SERVER_PID=$!
    set +m

    printf "Waiting for %s/api/health " "$BASE_URL"
    for _ in $(seq 1 120); do
      if curl -sf "$BASE_URL/api/health" >/dev/null; then break; fi
      if ! kill -0 "$SERVER_PID" 2>/dev/null; then
        echo; echo "The dev server exited:" >&2; tail -n 40 "$SERVER_LOG" >&2; exit 1
      fi
      printf "."; sleep 1
    done
    echo
    curl -sf "$BASE_URL/api/health" >/dev/null || { echo "No answer from $BASE_URL/api/health." >&2; exit 1; }
    # If something else took the port after the check above, our server died
    # on EADDRINUSE and the answer came from that other server.
    kill -0 "$SERVER_PID" 2>/dev/null || {
      echo "The dev server exited; $BASE_URL is someone else's:" >&2; tail -n 20 "$SERVER_LOG" >&2; exit 1; }
    # Persona sign-in needs the dev routes: fail here, once, rather than in
    # every test at launch.
    curl -sf "$BASE_URL/api/dev/personas" >/dev/null || {
      echo "$BASE_URL/api/dev/personas did not answer; see $SERVER_LOG." >&2; exit 1; }

    # 4. Tests. xcodebuild hands TEST_RUNNER_* variables to the test runner
    # without the prefix.
    #
    # Signed ad hoc ("Sign to Run Locally"), not CODE_SIGNING_ALLOWED=NO: an
    # unsigned app's Keychain writes fail in the Simulator, so the session
    # token from persona sign-in would vanish and every test would land on
    # sign-in. Ad hoc needs no team, certificate or profile.
    generate
    cd "$ROOT/ios"
    TEST_RUNNER_NAILSPA_API_BASE_URL="$BASE_URL" \
      xcodebuild test -project NailSpa.xcodeproj -scheme NailSpa \
      -destination "id=$UDID" -only-testing:NailSpaUITests \
      CODE_SIGN_IDENTITY=- CODE_SIGN_STYLE=Manual DEVELOPMENT_TEAM=
    ;;
  *)
    echo "usage: scripts/ios-test.sh [unit|ui [--reset]]" >&2
    exit 64
    ;;
esac
