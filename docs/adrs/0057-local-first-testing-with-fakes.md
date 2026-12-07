# 0057. Local-first testing: every flow runs in the iOS Simulator against a local stack

- Status: Accepted; no phone code, and the outbox holds pushes and in-app records, amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md)
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [architecture §14](../architecture.md#14-local-development-and-testing), [local-testing.md](../local-testing.md), [0044](0044-clock-is-only-source-of-now.md), [0056](0056-provider-seams-with-fakes.md), [0058](0058-dev-tools-guarded-dev-only.md), [0059](0059-localhost-only-seed-fictional-numbers.md)

## Context

Roughly's app always talks to production; one onboarding bug took three
releases of guessing from production logs. The owner requires every flow to
run end to end on one Mac with no real Twilio, APNs, Apple, Google or Claude.

## Decision

- The local stack: Docker Postgres (`:5433`), `pnpm db:reset` (schema + seed),
  `pnpm dev` with `DEV_AUTH=1` and fake providers; Debug iOS builds talk to
  `http://localhost:3000` (per-configuration `API_BASE_URL`, Debug-only
  `NSAllowsLocalNetworking`).
- Tools: dev personas, phone code `000000`, the **dev outbox** (in-memory, last
  500 texts/pushes/codes at `/dev/outbox`), the **dev clock**, `curl` of the cron
  tick, `nailspa://` links via `simctl openurl`, and real banners via
  `simctl push` (`SIM_PUSH=1`, `scripts/sim-push.sh`).
- `scripts/ios-test.sh ui` runs the XCUITest smoke flows against this stack.
- A bug is reproduced locally before it is fixed; a user-visible change is
  exercised in the Simulator and the PR says what was exercised.

## Consequences

- Positive: fast, free, safe iteration; bugs are proven, not guessed.
- Negative: CI cannot run the UI tests (no Docker on macOS runners); their result
  is the engineer's to report.

## Alternatives considered

- **Test against staging/production:** Roughly's pain.
- **Unit tests only:** misses integration and routing bugs.
