# 0026. Own thin auth layer (Apple and Google ID tokens via `jose`), not Auth.js

- Status: Accepted; Apple on iOS is the only sign-in (no Google, no web sign-in), amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md)
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [architecture §2.1–2.2](../architecture.md#21-one-session-model-for-app-and-web), [0027](0027-one-session-table-bearer-and-cookie.md), [0030](0030-identity-is-provider-sub-no-email-linking.md)

## Context

Both the iOS app and the website sign in with Apple or Google (Apple must be
offered wherever Google is). The iOS app already receives provider ID tokens
natively. Roughly removed NextAuth. Auth.js's Apple provider needs an OAuth
client secret, a JWT Apple lets live at most six months, so web sign-in would
silently break twice a year.

## Decision

- Verify the provider's ID token ourselves in one verifier,
  `src/lib/identity.ts`: `jose` `jwtVerify` against the provider's JWKS,
  checking signature, `iss`, `aud` (per client: bundle ID, services ID, iOS
  and web client IDs), `exp`, and `nonce` on the web.
- iOS posts the token to `/api/v1/auth/{apple,google}`. The web redirects to the
  provider with `response_mode=form_post` and receives the `id_token` at
  `/api/auth/{apple,google}/callback`; we never redeem Apple's `code`.
- The web state/nonce cookie is `SameSite=None; Secure; HttpOnly`, 10 minutes,
  HMAC-signed with `AUTH_SECRET` (a `Lax` cookie is dropped on the cross-site POST).
- Never echo the verification error.

## Consequences

- Positive: **no provider secrets** for sign-in; one code path for both clients.
- Negative: we own the security-sensitive verification code and its tests.
- Follow-ups: verify Google `form_post` works for the Web client type in M1;
  fall back to the Google Identity Services button posting to `/api/v1/auth/google`.

## Alternatives considered

- **Auth.js (NextAuth) v5:** own adapter schema, cookie semantics unlike the
  bearer path, account-linking behaviour to override, expiring Apple secret.
- **Hosted auth (Clerk, Auth0):** a vendor and cost for two providers.
