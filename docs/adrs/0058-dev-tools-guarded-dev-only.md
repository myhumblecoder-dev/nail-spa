# 0058. Dev personas and dev tools exist only in dev builds

- Status: Accepted
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [architecture §14.3](../architecture.md#143-dev-sign-in-as-personas), [architecture §14.9](../architecture.md#149-what-keeps-production-untouched), [0057](0057-local-first-testing-with-fakes.md)

## Context

Persona sign-in (`POST /api/dev/signin`) mints a real session for any seeded
user without a provider. In production that would be a skeleton key.

## Decision

- Every `/api/dev/*` route and `/dev/*` page goes through `devToolsEnabled()`:
  `NODE_ENV !== 'production' && DEV_AUTH === '1'`. Otherwise it answers **404**.
  Every Vercel deployment (previews too) builds with `NODE_ENV=production`, so
  they are dead there even if `DEV_AUTH` is set. A test asserts the 404.
- Personas are found by fixed ids only the seed creates.
- iOS: the persona picker, dev API calls, the localhost ATS exception and the
  `nailspa://` scheme exist only in Debug (`#if DEBUG`, a Debug-only plist
  script). CI builds Release and fails if any of them appear.

## Consequences

- Positive: rich local tooling with no production exposure.
- Negative: guards must never be weakened; reviewers check every change near them.

## Alternatives considered

- **Test accounts with real providers:** slow, needs credentials.
- **Feature flag in production:** one misconfiguration from a skeleton key.
