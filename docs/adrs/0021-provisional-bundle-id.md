# 0021. Bundle ID `dev.myhumblecoder.nailspa` (provisional)

- Status: Accepted
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [architecture §10.1](../architecture.md#101-project), [0022](0022-testflight-first-unlisted-distribution.md)

## Context

The bundle ID is baked into the App ID, Sign in with Apple, the APNs topic, the
Google iOS client, and the server's `AUTH_APPLE_BUNDLE_ID`/`APNS_BUNDLE_ID`. It
cannot change once an App Store record exists. Development needs one now.

## Decision

Use `dev.myhumblecoder.nailspa`, team `S84D3BXRYL` (Roughly's team), for
development. It is **provisional**: the prefix may change to a BotGuild one
before the App ID is registered. Registering it is an owner-only step.

## Consequences

- Positive: work can start; simulator and local pushes (`simctl push`) use it.
- Negative: changing it later touches `project.yml`, env vars, scripts and docs.
- Follow-ups: decide the final ID before registering the App ID (M1/M5);
  record the final choice in a superseding ADR.

## Alternatives considered

- **Register a BotGuild ID now:** irreversible before the owner has decided.
