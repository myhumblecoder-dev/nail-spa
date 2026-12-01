#!/bin/bash
# Runs the iOS tests the way CI does (AGENTS.md › Definition of done).
#
#   scripts/ios-test.sh unit   XCTest (NailSpaTests), no server needed; what CI runs
#   scripts/ios-test.sh ui     XCUITest smoke flows against the local stack (S4.2)
set -euo pipefail

MODE="${1:-unit}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT/ios"

xcodegen generate --quiet

# The first available iPhone, by UDID. A fixed device name breaks the day a
# runner image (or a newer local Xcode) ships a runtime without that device.
UDID=$(xcrun simctl list devices available | grep -m1 iPhone | grep -oE '[0-9A-F-]{36}' || true)
if [ -z "$UDID" ]; then
  echo "No available iPhone simulator." >&2
  exit 1
fi
echo "Using simulator $UDID"

case "$MODE" in
  unit)
    # CODE_SIGNING_ALLOWED=NO: a simulator test needs no signing identity, and
    # requiring one would tie CI to provisioning secrets.
    xcodebuild test -project NailSpa.xcodeproj -scheme NailSpa \
      -destination "id=$UDID" -only-testing:NailSpaTests CODE_SIGNING_ALLOWED=NO
    ;;
  ui)
    echo "scripts/ios-test.sh ui arrives with S4.2 (local stack + NailSpaUITests)." >&2
    exit 2
    ;;
  *)
    echo "usage: scripts/ios-test.sh [unit|ui]" >&2
    exit 64
    ;;
esac
