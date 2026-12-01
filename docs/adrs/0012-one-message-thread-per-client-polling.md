# 0012. One message thread per client with the owner, refreshed by polling

- Status: Accepted
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [PRD §8](../PRD.md#8-communication), [architecture §9](../architecture.md#9-notifications), [0051](0051-push-payloads-carry-route.md)

## Context

Clients need a way to reach Yoyo ("message Yoyo" is the next step on every
refusal). Volume is a few messages a day.

## Decision

- One `Message` thread per client, between that client and the owner; no
  client-to-client or group messages, no AI in the thread.
- The website polls the open thread every 15 seconds; iOS refreshes on open and
  on push. **No websockets** or realtime service.

## Consequences

- Positive: no realtime infrastructure on Vercel.
- Negative: web messages can be up to 15 s late.

## Alternatives considered

- **Websockets / a realtime provider:** a service to run for a trickle of messages.
- **SMS relay:** exposes numbers and costs per message.
