# 0073. The web session cookie is `__Host-ns_session` wherever it is Secure

- Status: Accepted
- Date: 2026-11-30
- Deciders: Orchestrator (review of PR #85)
- Related: [architecture §2.1](../architecture.md#21-one-session-model-for-app-and-web), [0027](0027-one-session-table-bearer-and-cookie.md) (whose cookie name this amends), [0029](0029-cookie-csrf-origin-check.md)

## Context

[0027](0027-one-session-table-bearer-and-cookie.md) names the website's
session cookie `ns_session`. A plain cookie name can be set by any subdomain
(`Domain=` the parent) or by a non-secure page, so something else on the
domain could plant a session of its choosing (session fixation) or shadow the
real one. Browsers refuse a cookie whose name starts with `__Host-` unless it
is `Secure`, has `Path=/` and has no `Domain`. Safari will not store a
`Secure` cookie from `http://localhost`, so local dev cannot use the prefix.

## Decision

- Wherever the cookie is `Secure` (every `APP_URL` other than
  `http://localhost` / `http://127.0.0.1`, and an unset one), it is named
  `__Host-ns_session`, with `HttpOnly; Secure; SameSite=Lax; Path=/` and no
  `Domain`.
- On local http it is `ns_session`, without `Secure`.
- `sessionCookieName()` in `src/lib/apiAuth.ts` decides; `authenticate` reads
  only that name, so in production a plain `ns_session` is ignored.
- Everything else in 0027 stands.

## Consequences

- Positive: no subdomain or plain-http page can set or override the session.
- Negative: two names to remember when debugging; local and production cookies
  are not interchangeable (they never were).
- Follow-ups: none. Nothing has shipped with the old name, so no browser
  holds a cookie to migrate.

## Alternatives considered

- **Keep `ns_session` everywhere:** leaves fixation by a subdomain possible.
- **`__Secure-` prefix:** still allows `Domain=`, so a subdomain could set it.
- **`__Host-` on localhost too:** Safari drops it, breaking local web sign-in.
