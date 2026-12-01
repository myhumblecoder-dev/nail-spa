#!/bin/bash
# Fails if a built app carries anything that must exist only in Debug
# (architecture §14.2, ADR 0058):
#   - NSAppTransportSecurity (the localhost exception) in Info.plist;
#   - the `nailspa` URL scheme in Info.plist;
#   - the string "/api/dev/" anywhere in the bundle (dev sign-in, dev clock…);
#   - the persona picker's "Developer: sign in as" heading (epics S4.2).
#
#   ios/scripts/check-release-build.sh path/to/NailSpa.app
#
# ios.yml runs it on a Release simulator build made with
# SWIFT_OPTIMIZATION_LEVEL=-Onone. With optimisation on, string literals of
# 15 bytes or fewer ("/api/dev/clock") are built inline as instructions and
# never appear as bytes, so the string check would pass on a leak; -Onone
# keeps them as strings and leaves DEBUG off. The real guard is the source
# rule (check-dev-sources.sh + NailSpa/Dev/ excluded from Release); this is
# the backstop. Pointed at a Debug build it must fail, which is how to check
# the check.
set -euo pipefail

APP="${1:?usage: check-release-build.sh path/to/NailSpa.app}"
PLIST="$APP/Info.plist"
[ -f "$PLIST" ] || { echo "No Info.plist at $PLIST" >&2; exit 1; }

failed=0

if /usr/libexec/PlistBuddy -c "Print :NSAppTransportSecurity" "$PLIST" >/dev/null 2>&1; then
  echo "FAIL: Info.plist contains NSAppTransportSecurity" >&2
  failed=1
fi

if /usr/libexec/PlistBuddy -c "Print :CFBundleURLTypes" "$PLIST" 2>/dev/null | grep -qE '^ *nailspa$'; then
  echo "FAIL: Info.plist registers the nailspa URL scheme" >&2
  failed=1
fi

# Every file in the bundle, not just the main executable: Debug builds put
# the code in NailSpa.debug.dylib, and a future framework could carry it too.
if grep -rla -- "/api/dev/" "$APP" >/dev/null; then
  echo "FAIL: the bundle contains \"/api/dev/\":" >&2
  grep -rla -- "/api/dev/" "$APP" >&2
  failed=1
fi

# The Release scenario of S4.2: the sign-in screen has no persona picker.
# PersonaPickerView lives in NailSpa/Dev/, so its heading must be absent.
if grep -rla -- "Developer: sign in as" "$APP" >/dev/null; then
  echo "FAIL: the bundle contains the persona picker (\"Developer: sign in as\"):" >&2
  grep -rla -- "Developer: sign in as" "$APP" >&2
  failed=1
fi

if [ "$failed" -ne 0 ]; then exit 1; fi
echo "OK: $APP carries no Debug-only keys, scheme, /api/dev/ strings or persona picker."
