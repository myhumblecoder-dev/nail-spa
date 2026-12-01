#!/bin/bash
# Adds the Debug-only keys to the *built* Info.plist (architecture §14.2):
#   - NSAppTransportSecurity › NSAllowsLocalNetworking, so the Simulator may
#     talk plain http to the local stack at localhost:3000 while ATS stays on
#     for the internet;
#   - the `nailspa` URL scheme, which stands in for universal links locally
#     (`xcrun simctl openurl booted nailspa://…`, §14.6).
#
# Run by the NailSpa target's post-build phase (project.yml), which Xcode runs
# before code signing. The checked-in Info.plist has neither key, so a Release
# build cannot carry them by mistake; ios.yml checks the Release build.
set -euo pipefail

if [ "${CONFIGURATION:-}" != "Debug" ]; then
  exit 0
fi

PLIST="${TARGET_BUILD_DIR}/${INFOPLIST_PATH}"
BUDDY=/usr/libexec/PlistBuddy

# Idempotent: an incremental build can hand us the plist we edited last time,
# and PlistBuddy's Add fails on an existing entry.
"$BUDDY" -c "Delete :NSAppTransportSecurity" "$PLIST" 2>/dev/null || true
"$BUDDY" -c "Add :NSAppTransportSecurity dict" "$PLIST"
"$BUDDY" -c "Add :NSAppTransportSecurity:NSAllowsLocalNetworking bool true" "$PLIST"

# Appended rather than replacing CFBundleURLTypes: Google Sign-In's reversed
# client ID scheme lives there too (architecture §10.1) and must survive.
if ! "$BUDDY" -c "Print :CFBundleURLTypes" "$PLIST" 2>/dev/null | grep -qE '^ *nailspa$'; then
  "$BUDDY" -c "Add :CFBundleURLTypes array" "$PLIST" 2>/dev/null || true
  COUNT=$("$BUDDY" -c "Print :CFBundleURLTypes" "$PLIST" | grep -c "^    Dict {" || true)
  "$BUDDY" -c "Add :CFBundleURLTypes:${COUNT} dict" "$PLIST"
  "$BUDDY" -c "Add :CFBundleURLTypes:${COUNT}:CFBundleURLName string dev.myhumblecoder.nailspa.dev" "$PLIST"
  "$BUDDY" -c "Add :CFBundleURLTypes:${COUNT}:CFBundleURLSchemes array" "$PLIST"
  "$BUDDY" -c "Add :CFBundleURLTypes:${COUNT}:CFBundleURLSchemes:0 string nailspa" "$PLIST"
fi
