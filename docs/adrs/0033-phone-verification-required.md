# 0033. Verifying a mobile number by text code is required for everyone

- Status: Superseded by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md)
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [PRD §7](../PRD.md#7-accounts-sign-in-and-terms), [architecture §2.5](../architecture.md#25-admission-state-machine), [0009](0009-invites-bound-to-mobile-number-no-email.md), [0031](0031-verified-phone-links-providers.md), [0049](0049-twilio-verify-and-messaging-a2p-10dlc.md)

## Context

Invites are bound to a number, providers are linked by the number, the
block list keys on it, and reminders go to it. Sign-in alone proves only an
Apple or Google account, which anyone can create in minutes.

## Decision

Before anything else after sign-in, every user enters a name and a mobile
number and confirms a 6-digit code sent by text (`POST /phone/start`,
`/phone/check`). A phone change re-verifies. US numbers only in v1. The
response to `phone/start` is identical for every number.

## Consequences

- Positive: each identity costs a real phone number; invites and blocks have an anchor.
- Negative: no number, no account; texting costs money (rate-limited, [0038](0038-rate-limits-in-postgres.md)).

## Alternatives considered

- **Optional phone:** breaks invite binding, linking and blocking.
- **Email verification:** weaker anchor and needs an email provider.
