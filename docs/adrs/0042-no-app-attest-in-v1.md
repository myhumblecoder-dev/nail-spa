# 0042. No App Attest in v1

- Status: Accepted; the gates (no phone code, first-redeemer invite links) amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md)
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [architecture §8.3](../architecture.md#83-app-attest-not-in-v1)

## Context

Roughly uses App Attest because its costly model calls are reachable by anyone
with an Apple ID. Here the same API is reachable from the website, so a script
would simply use the web paths.

## Decision

No App Attest. The gates that matter are the phone code (Twilio Fraud Guard,
US-only, our rate limits), number-bound invites, the phrase plus two human
confirmations plus Yoyo's approval, and per-route rate limits.

## Consequences

- Positive: avoids a three-stage rollout (server-optional, client ships,
  enforce) for no added protection.
- Follow-ups: revisit if an iOS-only costly endpoint ever appears.

## Alternatives considered

- **App Attest (Roughly):** cannot gate a web-reachable API.
