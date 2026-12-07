#!/bin/bash
# Renders the app icon from its committed source, ios/design/app-icon.svg,
# into AppIcon.appiconset: the light (App Store) icon plus the iOS 18 dark and
# tinted variants. Re-run after editing the SVG and commit both.
#
#   ios/scripts/render-app-icon.sh
set -euo pipefail

IOS="$(cd "$(dirname "$0")/.." && pwd)"
SVG="$IOS/design/app-icon.svg"
OUT="$IOS/NailSpa/Assets.xcassets/AppIcon.appiconset"

for variant in light dark tinted; do
  png="$OUT/AppIcon-$variant.png"
  swift "$IOS/scripts/render-app-icon.swift" "$SVG" "$png" "$variant"
  # The App Store rejects an icon with an alpha channel; prove there isn't one.
  if sips -g hasAlpha "$png" | grep -q 'hasAlpha: yes'; then
    echo "FAIL: $png has an alpha channel" >&2; exit 1
  fi
  sips -g pixelWidth -g pixelHeight "$png" | grep -q 'pixelWidth: 1024' || {
    echo "FAIL: $png is not 1024 px wide" >&2; exit 1; }
  echo "wrote $png"
done
