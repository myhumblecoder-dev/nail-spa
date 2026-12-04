# 0062. Two path-filtered CI workflows; iOS CI runs unit tests only

- Status: Accepted; `ci.yml` also runs the database tests, amended by [0106](0106-ci-runs-database-tests-in-a-service-container.md)
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [architecture §11](../architecture.md#11-testing), [AGENTS.md "Definition of done"](../../AGENTS.md#definition-of-done), [0057](0057-local-first-testing-with-fakes.md)

## Context

Server and iOS changes need different runners; macOS minutes are expensive and
GitHub's macOS runners have no Docker for the local Postgres.

## Decision

- `ci.yml` (server): lint, build, typecheck, `pnpm exec vitest run`; ignores `ios/**`.
- `ios.yml` (exact inverse paths, `macos-26`): `xcodegen generate`, first
  available iPhone simulator by UDID, `NailSpaTests`, then a Release simulator
  build checked for dev-only keys, scheme and `/api/dev/` strings.
- UI smoke tests (`scripts/ios-test.sh ui`) run locally; the engineer reports the result.
- `ios-cd.yml` is manual and owner-approved.

## Consequences

- Positive: fast, cheap CI; Release leak check on every iOS change.
- Negative: UI flows are not CI-verified.

## Alternatives considered

- **One workflow for everything:** macOS minutes on every server change.
- **Fixed simulator name:** breaks when a runtime lacks it.
