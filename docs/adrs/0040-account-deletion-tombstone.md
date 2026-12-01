# 0040. Account deletion leaves a nameless tombstone row

- Status: Accepted
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [architecture §5.1](../architecture.md#51-membership), [architecture §10.5](../architecture.md#105-account-deletion-privacy), [PRD §7](../PRD.md#7-accounts-sign-in-and-terms), [0039](0039-block-list-hmac-identity-key.md), [0041](0041-apple-token-revocation-on-deletion.md)

## Context

The App Store requires in-app account deletion (5.1.1(v)). But other members'
`invitedById` and Yoyo's payments log point at the user; hard deletion with
`SetNull` would silently erase who invited whom.

## Decision

- Deletion sets `status = DELETED` and removes name, phone, email, `Account`s,
  `Session`s, device tokens, messages and notes; upcoming bookings are cancelled
  (`cancelledBy SYSTEM`). Past bookings stay, pointing at the nameless row.
- `Booking.client` is `onDelete: Restrict` so an accidental hard delete fails loudly.
- Block-list entries are kept ([0039](0039-block-list-hmac-identity-key.md)).
- A new sign-in after deletion is a new person.
- API: `DELETE /api/v1/me` with `{confirm: "DELETE"}`; the app clears its token
  only after the server confirms.

## Consequences

- Positive: personal data removed; tree shape and payment history intact.
- Negative: tombstone rows accumulate (trivial at this scale).

## Alternatives considered

- **Hard delete with cascades:** erases Yoyo's records and the tree.
- **Soft delete keeping personal data:** fails the App Store rule.
