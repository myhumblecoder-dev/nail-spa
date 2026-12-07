# 0050. Push through APNs directly with a token-based key

- Status: Accepted
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [architecture §1 table](../architecture.md#1-system-overview), [architecture §9](../architecture.md#9-notifications), [0051](0051-push-payloads-carry-route.md)

## Context

Only the iOS app receives pushes. Roughly already has a tested HTTP/2 APNs
sender (`src/lib/push.ts`).

## Decision

- Send to APNs directly with a `.p8` token key (`APNS_PRIVATE_KEY`, `APNS_KEY_ID`,
  `APNS_TEAM_ID`, `\n`-escaped in the env var), reusing Roughly's `push.ts`.
- Each `DeviceToken` stores its `apnsEnv` (sandbox/production) so one server
  pushes to Debug and TestFlight builds alike.
- `src/lib/notify.ts` is the one place deciding channels per event.

## Consequences

- Positive: no third party; already written and tested.
- Negative: no Android push (Android clients get texts and the website).

## Alternatives considered

- **Firebase Cloud Messaging / OneSignal:** a vendor and SDK for one platform.
