# 0031. A verified phone links sign-in providers: the phone is the person

- Status: Superseded by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md)
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [architecture §2.4](../architecture.md#24-account-linking-the-phone-is-the-person), [0030](0030-identity-is-provider-sub-no-email-linking.md), [0033](0033-phone-verification-required.md)

## Context

A member who joined with Apple on iPhone and later signs in with Google on a
laptop gets a fresh, empty user. We need a safe proof that it is the same person.

## Decision

- `User.phone` is unique (E.164). When a new `PENDING` user verifies a phone
  that already belongs to an `ACTIVE` member, the server moves the new `Account`
  onto that member, deletes the empty user, and re-issues the session.
- Only an empty user may be merged away (no request, bookings or messages).
- A phone belonging to a removed or blocked identity is refused, neutrally.
- "Add Apple / Google sign-in" from Settings while signed in is allowed later (not v1).

## Consequences

- Positive: proof of the phone (a fresh code) is proof of identity; no
  support tickets for "I signed in with the other button".
- Negative: whoever controls the number controls the account (SIM-swap risk,
  accepted at this scale).

## Alternatives considered

- **Email linking:** see [0030](0030-identity-is-provider-sub-no-email-linking.md).
- **No linking:** duplicate people and lost bookings.
