# 0039. Block list stores HMACs under `IDENTITY_HMAC_KEY`, which is never rotated

- Status: Accepted; block rows cover the Apple `sub` and email only, amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md)
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [architecture §5.5](../architecture.md#55-removal-and-the-block-list), [PRD §4.4](../PRD.md#44-removing-and-blocking), [0040](0040-account-deletion-tombstone.md)

## Context

A removed client must stay out permanently, even after deleting their account,
yet we should not keep their phone or email after deletion. A plain SHA-256 of a
phone number is brute-forced in minutes.

## Decision

- Removal writes `BlockedIdentity` rows for the phone, each account email and
  each `apple:`/`google:` `sub`, storing `HMAC-SHA256(IDENTITY_HMAC_KEY, normalised value)`.
  The name at removal is kept in plaintext, owner-only, for similar-name flags.
- The table has no foreign key to `User`, so it survives deletion by construction.
- Checked at sign-in (sub, email) and phone verification (phone); a hit gets
  the same neutral refusal as any other.
- **`IDENTITY_HMAC_KEY` is never rotated** (rotation silently unblocks everyone)
  and is deliberately separate from the rotatable `AUTH_SECRET`. Changing it
  anywhere needs the owner's OK.

## Consequences

- Positive: recognise a returning identity without keeping it.
- Negative: losing the key loses the block list; the key is a forever secret.

## Alternatives considered

- **Plaintext identifiers:** keeps personal data after deletion.
- **Unkeyed hash:** reversible for phone numbers.
- **Derive from `AUTH_SECRET`:** ties a never-rotate key to a rotatable one.
