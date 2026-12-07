#!/bin/bash
# Tests check-dev-sources.sh against throwaway source trees: a check that has
# never been seen to fail proves nothing. Run by ios.yml before the check
# itself runs on the real sources.
set -euo pipefail

CHECK="$(cd "$(dirname "$0")" && pwd)/check-dev-sources.sh"
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

pass=0
fail=0
expect() { # expect <0|1> <name> <tree>
  if "$CHECK" "$3" >/dev/null 2>&1; then got=0; else got=1; fi
  if [ "$got" = "$1" ]; then pass=$((pass + 1)); echo "ok   $2"
  else fail=$((fail + 1)); echo "FAIL $2 (exit $got, expected $1)"; fi
}

# A dev path in an ordinary app file must fail the check.
mkdir -p "$TMP/leak/Networking"
printf 'let path = "/api/dev/signin"\n' > "$TMP/leak/Networking/Leak.swift"
expect 1 "dev path outside Dev/ fails" "$TMP/leak"

# Inside a nested folder that merely ends in "Dev" is still outside Dev/.
mkdir -p "$TMP/nested/Views/Dev"
printf 'let path = "/api/dev/clock"\n' > "$TMP/nested/Views/Dev/Clock.swift"
expect 1 "dev path in a nested */Dev/ folder fails" "$TMP/nested"

# The same path inside Dev/ is allowed.
mkdir -p "$TMP/ok/Dev" "$TMP/ok/Networking"
printf 'let path = "/api/dev/signin"\n' > "$TMP/ok/Dev/DevRoutes.swift"
printf 'let path = "/api/v1/me"\n' > "$TMP/ok/Networking/API.swift"
expect 0 "dev path inside Dev/ passes" "$TMP/ok"

echo "$pass passed, $fail failed"
[ "$fail" -eq 0 ]
