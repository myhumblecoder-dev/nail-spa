# 0034. Terms acceptance is versioned and re-asked on change

- Status: Accepted
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [PRD §7](../PRD.md#7-accounts-sign-in-and-terms), [architecture §2.5](../architecture.md#25-admission-state-machine), [0032](0032-admission-stage-computed-server-side.md)

## Context

Clients agree to Yoyo's studio terms and BotGuild AI LLC's platform terms and
privacy policy. Yoyo's terms (cancellations, no-shows) will change.

## Decision

- Studio terms and platform terms are accepted together in one step.
  `User.termsAcceptedAt` and `termsVersion` record when and which version.
- `Settings.termsVersion` is bumped automatically when `studioTerms` changes.
  A member whose version is lower returns to `needs_terms` at the next request.
- `POST /terms/accept {version}` must equal the current version.

## Consequences

- Positive: a provable record of who agreed to what.
- Negative: a typo fix in the terms re-asks everyone.

## Alternatives considered

- **Accept once, forever:** can't enforce updated cancellation rules.
- **Separate acceptance per document:** extra screens for no benefit.
