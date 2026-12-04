# 0049. Twilio Verify for codes and Messaging Service for texts, A2P 10DLC under the LLC

- Status: Superseded by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md)
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [architecture §6.3](../architecture.md#63-twilio), [PRD §8](../PRD.md#8-communication), [0033](0033-phone-verification-required.md), [0055](0055-idempotent-sends-via-notice.md)

## Context

The app texts codes, invites, confirmations and reminders to US numbers. US
application-to-person texting from a 10-digit number must be registered (A2P
10DLC) or it is blocked. Approval takes days to weeks.

## Decision

- **Twilio Verify** for phone codes (generation, expiry, retries, Fraud Guard;
  we never store a code). Geo permissions: US only.
- **Twilio Messaging Service** for everything else, with Advanced Opt-Out. STOP
  is learned from send error 21610 and recorded as `smsOptedOutAt`; no inbound webhooks.
- A2P 10DLC Brand registered to **BotGuild AI LLC**, with a low-volume Standard
  campaign; registration starts in M1 and is an owner-approved action.
  Fallback: a toll-free number with toll-free verification.
- Every text starts with the studio name; only the day-before reminder contains the address.

## Consequences

- Positive: compliant delivery; Verify handles code security for us.
- Negative: registration lead time; per-message cost.

## Alternatives considered

- **Own code table + any SMS API:** we'd own expiry, retries and fraud defences.
- **Unregistered long code:** blocked by carriers.
