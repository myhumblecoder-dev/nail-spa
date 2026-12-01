# 0027. One Session table for iOS bearer tokens and web httpOnly cookies

- Status: Accepted; cookie name amended by [0073](0073-host-prefixed-session-cookie.md)
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [architecture §2.1](../architecture.md#21-one-session-model-for-app-and-web), `src/lib/apiAuth.ts`, [0028](0028-session-tokens-stored-as-sha256.md), [0029](0029-cookie-csrf-origin-check.md)

## Context

Two clients need sessions. Separate mechanisms mean two expiry rules and two
revocation paths that can disagree (a removed member still signed in on one).

## Decision

- After verifying the provider token, the server mints a row in `Session`
  (256-bit random token, **30-day expiry enforced at read time**).
- iOS receives it as a bearer token (Keychain,
  `kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly`). The website receives it in
  the `ns_session` cookie: `HttpOnly; Secure; SameSite=Lax; Path=/`.
- One `authenticate(request)` reads `Authorization: Bearer` first, the cookie second.
- Sign-out deletes the row; removal and deletion delete all the user's rows.

## Consequences

- Positive: one revocation path; signing out a phone and a browser are the same.
- Negative: a database read per request (fine at this scale).
- Follow-ups: `apiAuth.ts` currently has only the bearer path; the cookie path
  and `requireMember`/`requireOwner` are still to build.

## Alternatives considered

- **Stateless JWT sessions:** cannot be revoked on removal without a denylist.
- **Separate web and app session stores:** two rules to keep in agreement.
