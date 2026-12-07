# 0032. One admission stage, computed on the server; clients render it

- Status: Accepted; the `needs_phone` stage removed by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md)
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [architecture §2.5](../architecture.md#25-admission-state-machine), [ux-design §3.1](../ux-design.md#31-role-routing-both-platforms), [0014](0014-one-ios-app-two-modes.md)

## Context

Admission depends on several facts: status, phone verification, terms version,
an invite code or a join request. Two clients deciding this separately would
drift, and a client-side check is no security.

## Decision

- The server computes one `stage` (`needs_phone`, `needs_terms`, `needs_door`,
  `request_pending`, `request_declined`, `active`, `removed`) with the pure
  function `admissionStage()` in `src/lib/membership.ts`.
- `GET /api/v1/me` returns it; iOS and web render the screen for that stage and
  nothing else. Order: sign in → phone → terms → admitted.
- Every active-only route checks the stage (so a new terms version blocks
  access), not just `status`.

## Consequences

- Positive: one tested source of truth; clients stay thin.
- Negative: adding a stage is a coordinated server + client change.
- Follow-ups: `admissionStage()` is not yet written in `membership.ts`.

## Alternatives considered

- **Clients infer stage from raw fields:** duplicated logic in Swift and TS.
