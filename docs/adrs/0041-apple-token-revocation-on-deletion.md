# 0041. Revoke Sign in with Apple tokens on account deletion

- Status: Accepted; "the user sees no extra step" amended by [0116](0116-account-deletion-reauthorizes-with-apple-and-is-offered-on-every-screen.md)
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [architecture §10.5](../architecture.md#105-account-deletion-privacy), [0026](0026-own-thin-auth-layer-not-authjs.md), [0040](0040-account-deletion-tombstone.md)

## Context

Apple expects apps using Sign in with Apple to revoke the user's tokens on
account deletion (`appleid.apple.com/auth/revoke`). That needs an authorization
code exchanged with a client secret, the one secret the auth design otherwise avoids.

## Decision

- The iOS app sends a fresh `authorizationCode` with the delete request. The
  server exchanges it and revokes, using a client-secret JWT **minted per call**
  from a Sign in with Apple key (`.p8`, which does not expire).
- For web-only Apple users, revocation is best-effort.
- The user sees no extra step.

## Consequences

- Positive: meets Apple's expectation without a six-monthly expiring secret.
- Negative: one more secret (the SIWA `.p8`) in Vercel.
- Follow-ups: confirm against current App Review guidance in M5.

## Alternatives considered

- **Skip revocation:** App Review risk.
- **Static client-secret JWT:** expires within six months and breaks silently.
