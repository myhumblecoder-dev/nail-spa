# 0029. CSRF: cookie-authenticated mutations must carry a matching `Origin`

- Status: Accepted
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [architecture §2.1](../architecture.md#21-one-session-model-for-app-and-web), [0015](0015-nextjs-api-routes-on-vercel-pro.md), [0027](0027-one-session-table-bearer-and-cookie.md)

## Context

The website's session rides in a cookie, so a cross-site form could submit
mutations as the signed-in user. All mutations go through `/api/v1/*`, which
gives one place to check.

## Decision

A mutating request authenticated **by cookie** must carry an `Origin` header
equal to `APP_URL`, else it is refused. Bearer-authenticated requests are exempt
(a browser cannot attach the header on its own). The session cookie is
`SameSite=Lax` as a second layer.

## Consequences

- Positive: one simple rule, no CSRF tokens in forms.
- Negative: requests from other origins (e.g. a future second domain) need `APP_URL` handling.

## Alternatives considered

- **Synchronizer CSRF tokens:** more moving parts for the same protection.
- **`SameSite=Strict` only:** breaks arriving from a texted link while signed in.
