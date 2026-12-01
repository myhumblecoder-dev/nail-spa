# 0014. One iOS app with owner and client modes, chosen by the server's role

- Status: Accepted
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [architecture §1 table](../architecture.md#1-system-overview), [architecture §10.3](../architecture.md#103-structure), [0032](0032-admission-stage-computed-server-side.md), [0065](0065-owner-tabs.md)

## Context

The owner and the clients need very different screens, but the owner is one
person. Two apps mean two App Store records, two reviews and two release trains.

## Decision

One binary. `RootView` switches on `me.stage` from `GET /api/v1/me`, then on
`me.role` for active members: owner tabs or client tabs. The app never decides
the role itself; there is no "switch mode" control.

## Consequences

- Positive: one review, one release; Yoyo cannot accidentally act as a client.
- Negative: owner screens ship to every client's phone (inert without the
  role); App Review must be told how owner mode works ([0023](0023-app-review-demo-account.md)).

## Alternatives considered

- **Separate owner app:** two records and reviews for one user.
- **Client-side mode toggle:** a way to land in the wrong mode.
