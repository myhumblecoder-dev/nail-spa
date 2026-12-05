#!/bin/bash
# Sends a route-carrying push to the Simulator, so a tap on the banner
# exercises the app's routing (architecture §9, §14; ADR 0051, ADR 0057).
#
#   scripts/sim-push.sh <route> <title> <body>
#   scripts/sim-push.sh /owner/requests/req_priya "New request" "Priya Shah — 1 of 2 confirmed"
#   SIM_UDID=<udid> scripts/sim-push.sh /messages "Yoyo" "See you tomorrow!"
#
# The payload has the same shape the server's apnsPayload() builds
# (src/lib/providers/apnsPayload.ts): {aps: {alert: {title, body}, sound},
# route}. The app must have notification permission: sign in as Yoyo or an
# active client, and tap Allow when the app asks (PushRouteUITests does).
#
# SIM_UDID picks the simulator (default: "booted", which is ambiguous when
# more than one is booted). APNS_BUNDLE_ID overrides the bundle, as for the
# server's fake push.
set -euo pipefail

if [ "$#" -ne 3 ]; then
  echo "usage: scripts/sim-push.sh <route> <title> <body>" >&2
  exit 64
fi
ROUTE="$1"; TITLE="$2"; BODY="$3"

# Routes are app paths, never URLs (links.ts); a URL here is a mistake the
# app would quietly treat as unknown and open the landing tab.
case "$ROUTE" in
  /*) ;;
  *) echo "The route must be an app path starting with \"/\", got \"$ROUTE\"." >&2; exit 64 ;;
esac

DEVICE="${SIM_UDID:-booted}"
BUNDLE_ID="${APNS_BUNDLE_ID:-dev.myhumblecoder.nailspa}"

# Built by node so quotes, dashes and emoji in the text are escaped correctly.
PAYLOAD=$(ROUTE="$ROUTE" TITLE="$TITLE" BODY="$BODY" node -e '
  const { ROUTE, TITLE, BODY } = process.env
  process.stdout.write(JSON.stringify({
    aps: { alert: { title: TITLE, body: BODY }, sound: "default" },
    route: ROUTE,
  }))
')

echo "$PAYLOAD"
# "-" reads the payload from stdin, as the server's fake push does.
printf '%s' "$PAYLOAD" | xcrun simctl push "$DEVICE" "$BUNDLE_ID" -
