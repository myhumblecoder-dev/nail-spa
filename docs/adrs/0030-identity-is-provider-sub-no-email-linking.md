# 0030. Identity is `(provider, sub)`; never auto-link accounts by email

- Status: Accepted; the name is asked for at the terms step, not the phone step, amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md)
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [architecture §2.3](../architecture.md#23-names-emails-and-apples-first-time-only), [0031](0031-verified-phone-links-providers.md)

## Context

Apple sends the email only on the first authorization (often a Hide My Email
relay) and the name only to the client, also only the first time. Linking
accounts on an unverified email claim is an account-takeover path.

## Decision

- A sign-in identity is `Account(provider, providerAccountId = sub)`, unique
  together. Email is stored per account as information, never as a key.
- An email is **not** required to sign in (unlike Roughly).
- The iOS app forwards `fullName` on every sign-in and the server keeps the
  first non-empty one; the name is confirmed at the phone step.
- Never merge two users because their emails match.

## Consequences

- Positive: relay addresses and missing emails don't break sign-in; no takeover by email.
- Negative: one person with Apple and Google starts as two users until the
  phone links them ([0031](0031-verified-phone-links-providers.md)).

## Alternatives considered

- **Email as identity / auto-link by email:** unreliable with relays, and unsafe.
