# 0028. Session tokens are stored as SHA-256 hashes

- Status: Accepted
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [architecture §2.1](../architecture.md#21-one-session-model-for-app-and-web), `src/lib/apiAuth.ts` (`hashToken`), [0047](0047-invite-codes-hashed-single-use.md)

## Context

Roughly stores session tokens in plaintext, so a database read (a leaked backup,
a preview pointed at the wrong DB) is a list of live sign-ins.

## Decision

The `Session` table stores `tokenHash = sha256(token)`; the token exists only on
the device or in the cookie. Lookups hash the presented token. No salt or slow
hash: the token is 256 random bits, not a password.

## Consequences

- Positive: a database leak cannot be replayed as sign-ins.
- Negative: sessions cannot be shown or recovered, only revoked.

## Alternatives considered

- **Plain tokens (Roughly):** leak = account takeover.
- **bcrypt/argon2:** pointless cost for high-entropy random tokens.
