# 0047. Invite codes: 128-bit, stored hashed, single-use, expiring

- Status: Accepted; redemption no longer requires a matching phone, amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md)
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [architecture §5.3](../architecture.md#53-invites), [PRD §10](../PRD.md#10-privacy-and-safety), [0009](0009-invites-bound-to-mobile-number-no-email.md), [0028](0028-session-tokens-stored-as-sha256.md)

## Context

An invite link is a credential. A database leak should not yield usable links,
and a link must work once.

## Decision

- Code: 128 random bits, base64url (22 chars), in `https://<domain>/i/<code>`.
  The table stores `codeHash = sha256(code)`; the code exists only in the link.
- Expiry: `inviteTtlDays` (default 7). The inviter can revoke an unused invite.
- Redemption is one conditional update
  (`where: { id, usedAt: null, revokedAt: null, expiresAt: { gt: now } }`);
  count 0 means used or expired. `usedById @unique` forbids reuse.
- Redemption also requires the verified phone to equal `toPhone` ([0009](0009-invites-bound-to-mobile-number-no-email.md)).

## Consequences

- Positive: leaked rows are useless; races cannot redeem twice.
- Negative: a lost link cannot be re-shown; the inviter sends a new one.

## Alternatives considered

- **Short human-readable codes:** guessable.
- **Plain codes in the DB:** a leak is a bag of invites.
