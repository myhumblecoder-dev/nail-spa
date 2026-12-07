#!/bin/bash
# Tests check-release-build.sh against throwaway app bundles: a check that has
# never been seen to fail proves nothing. Run by ios.yml before the check
# itself runs on the real Release build; ios-cd.yml runs the check, with
# --signed, on the archive it uploads.
set -euo pipefail

CHECK="$(cd "$(dirname "$0")" && pwd)/check-release-build.sh"
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

pass=0
fail=0
expect() { # expect <0|1> <name> <check args…>
  local want="$1" name="$2"
  shift 2
  if "$CHECK" "$@" >/dev/null 2>&1; then got=0; else got=1; fi
  if [ "$got" = "$want" ]; then pass=$((pass + 1)); echo "ok   $name"
  else fail=$((fail + 1)); echo "FAIL $name (exit $got, expected $want)"; fi
}

# make_app <api base url> <app domain>: prints the path of a bundle that has
# everything a store build needs, with the given API origin and app domain.
make_app() {
  # A fresh directory each time: this runs in a $(…) subshell, so no counter
  # kept here would survive to the next call.
  local app
  app="$(mktemp -d "$TMP/app.XXXXXX")/NailSpa.app"
  mkdir "$app"
  local plist="$app/Info.plist"
  plutil -create xml1 "$plist"
  plutil -insert CFBundleIdentifier -string dev.myhumblecoder.nailspa "$plist"
  plutil -insert CFBundleExecutable -string NailSpa "$plist"
  plutil -insert NSApiBaseURL -string "$1" "$plist"
  plutil -insert NailSpaAppDomain -string "$2" "$plist"
  plutil -insert CFBundleIcons -json '{"CFBundlePrimaryIcon":{"CFBundleIconName":"AppIcon"}}' "$plist"
  : > "$app/AppIcon60x60@2x.png"
  : > "$app/PrivacyInfo.xcprivacy"
  # Any Mach-O will do as the executable: codesign needs one to sign.
  cp /usr/bin/true "$app/NailSpa"
  echo "$app"
}

# sign_app <app> <aps-environment> <applinks domain> [get-task-allow]: an
# ad-hoc signature carrying those entitlements, standing in for the
# distribution signature an archive has.
sign_app() {
  local ent
  ent="$(dirname "$1")/entitlements.plist"
  # Written out rather than built with plutil, whose key paths split
  # "com.apple.developer.associated-domains" at every dot.
  {
    echo '<?xml version="1.0" encoding="UTF-8"?>'
    echo '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">'
    echo '<plist version="1.0"><dict>'
    echo "<key>aps-environment</key><string>$2</string>"
    echo "<key>com.apple.developer.associated-domains</key><array><string>applinks:$3</string></array>"
    if [ -n "${4:-}" ]; then echo "<key>get-task-allow</key><$4/>"; fi
    echo '</dict></plist>'
  } > "$ent"
  codesign --force --sign - --entitlements "$ent" "$1" >/dev/null 2>&1
}

PROD=https://yocandynails.beauty
DOMAIN=yocandynails.beauty

# The baseline: without it, every failure below could be failing for an
# unrelated reason.
expect 0 "a complete Release bundle passes" "$(make_app "$PROD" "$DOMAIN")"

app=$(make_app "$PROD" "$DOMAIN")
plutil -insert NSAppTransportSecurity -json '{"NSAllowsLocalNetworking":true}' "$app/Info.plist"
expect 1 "the Debug ATS exception fails" "$app"

app=$(make_app "$PROD" "$DOMAIN")
rm "$app/PrivacyInfo.xcprivacy"
expect 1 "a missing privacy manifest fails" "$app"

app=$(make_app "$PROD" "$DOMAIN")
rm "$app/AppIcon60x60@2x.png"
expect 1 "a missing app icon fails" "$app"

# The API origin.
expect 1 "http fails" "$(make_app http://yocandynails.beauty "$DOMAIN")"
expect 1 "a path fails" "$(make_app https://yocandynails.beauty/api "$DOMAIN")"
expect 1 "the old .invalid placeholder fails" "$(make_app https://nailspa.invalid "$DOMAIN")"
expect 1 "localhost fails" "$(make_app https://localhost "$DOMAIN")"
# RFC 2606 names, mDNS names and IP literals: none is a production server.
expect 1 "example.com fails" "$(make_app https://example.com "$DOMAIN")"
expect 1 "a subdomain of example.net fails" "$(make_app https://api.example.net "$DOMAIN")"
expect 1 "example.org fails" "$(make_app https://example.org "$DOMAIN")"
expect 1 "a .local host fails" "$(make_app https://studio.local "$DOMAIN")"
expect 1 "an IPv4 literal fails" "$(make_app https://192.168.1.10 "$DOMAIN")"
expect 1 "an IPv6 literal fails" "$(make_app 'https://[::1]' "$DOMAIN")"
# Only the reserved names themselves: a real domain containing the word passes.
expect 0 "a real host merely containing \"example\" passes" "$(make_app https://myexample.com "$DOMAIN")"

# The app domain the applinks entitlement claims: the same rule.
expect 1 "an app domain on example.com fails" "$(make_app "$PROD" example.com)"
expect 1 "an app domain on .local fails" "$(make_app "$PROD" studio.local)"
expect 1 "an app domain that is an IP literal fails" "$(make_app "$PROD" 10.0.0.1)"

# --signed: the archive ios-cd.yml uploads. Its entitlements are real only
# once signed, so this is where a Debug value would show.
expect 1 "--signed on an unsigned bundle fails" --signed "$(make_app "$PROD" "$DOMAIN")"

app=$(make_app "$PROD" "$DOMAIN"); sign_app "$app" production "$DOMAIN"
expect 0 "--signed with production APNs and the app domain passes" --signed "$app"

app=$(make_app "$PROD" "$DOMAIN"); sign_app "$app" development "$DOMAIN"
expect 1 "--signed with development APNs fails" --signed "$app"

app=$(make_app "$PROD" "$DOMAIN"); sign_app "$app" production other.example.com
expect 1 "--signed without applinks for the app domain fails" --signed "$app"

# A dot in the domain matched as "any character" would let this through.
app=$(make_app "$PROD" "$DOMAIN"); sign_app "$app" production yocandynails-beauty
expect 1 "--signed with applinks for a lookalike domain fails" --signed "$app"

app=$(make_app "$PROD" "$DOMAIN"); sign_app "$app" production "$DOMAIN" true
expect 1 "--signed with get-task-allow (a development signature) fails" --signed "$app"

echo "$pass passed, $fail failed"
[ "$fail" -eq 0 ]
