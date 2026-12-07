# 0009. Invites require the friend's mobile number; no email invites in v1

- Status: Superseded by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md)
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [architecture §5.3](../architecture.md#53-invites), [architecture §1 table (Email)](../architecture.md#1-system-overview), [PRD §4.2](../PRD.md#42-door-1--invite), [0047](0047-invite-codes-hashed-single-use.md), [0033](0033-phone-verification-required.md)

## Context

Invites that can be forwarded get sold (Clubhouse). An early PRD draft allowed
"mobile number or email", but an email-only invite cannot be bound to anything the
redeemer must prove, and an email provider would be one more integration just
for invites.

## Decision

- Every invite carries the friend's mobile number (`Invite.toPhone`, E.164).
  Redemption requires the redeemer's **verified** phone to equal it; a forwarded
  link admits nobody.
- Delivery is a Twilio text to `toPhone`, and the link is also returned once to
  the inviter for their own share sheet (iMessage from a friend is the likelier tap).
- **No email invites and no email provider in v1.**

## Consequences

- Positive: a leaked link is useless; one fewer vendor.
- Negative: inviting someone requires their mobile number.
- Follow-ups: none; PRD §4.2 and the UX invite copy now say number only.

## Alternatives considered

- **Email invites:** unbindable, and need an email provider.
- **Open links with expiry only:** forwardable until they expire.
