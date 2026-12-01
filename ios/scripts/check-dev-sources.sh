#!/bin/bash
# Fails if "/api/dev" appears in any app Swift file outside NailSpa/Dev/.
#
#   ios/scripts/check-dev-sources.sh [app-source-dir]   (default: ios/NailSpa)
#
# Why a source rule and not only the binary check: with optimisation on, Swift
# materialises string literals of 15 bytes or fewer inline as instructions
# (e.g. "/api/dev/clock"), so grepping a Release binary cannot see them. The
# rule makes the binary check unnecessary for correctness: NailSpa/Dev/ is
# excluded from Release in project.yml (EXCLUDED_SOURCE_FILE_NAMES), and this
# keeps dev paths from living anywhere else (architecture §14.2, ADR 0058).
#
# check-dev-sources.test.sh proves it fails on a file that breaks the rule.
set -euo pipefail

SRC="${1:-$(cd "$(dirname "$0")/.." && pwd)/NailSpa}"
[ -d "$SRC" ] || { echo "No source directory at $SRC" >&2; exit 1; }

hits=$(grep -rlF --include='*.swift' -- "/api/dev" "$SRC" | grep -v "^$SRC/Dev/" || true)

if [ -n "$hits" ]; then
  echo "FAIL: \"/api/dev\" outside $SRC/Dev/ (move it there; that folder is excluded from Release):" >&2
  echo "$hits" >&2
  exit 1
fi
echo "OK: \"/api/dev\" appears only under $SRC/Dev/."
