# 0059. The seed runs only against localhost and uses fictional phone numbers

- Status: Accepted; the owner bootstrap reference (now `OWNER_EMAIL`) amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md)
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [architecture §14.4](../architecture.md#144-seed-pnpm-dbseed), [0017](0017-db-push-guarded-to-production-additive-only.md), [0057](0057-local-first-testing-with-fakes.md)

## Context

`pnpm db:reset` force-resets the schema. Pointed at the wrong `DATABASE_URL`
it would wipe real data; seeded numbers could text real people through a
misconfigured provider.

## Decision

- `prisma/seed.ts` and `db:reset` refuse unless the `DATABASE_URL` host is
  `localhost` or `127.0.0.1`. Nobody works around it.
- Seeded phones use the reserved fictional `555-01xx` range.
- The seed is idempotent (fixed ids, upserts) and dates are relative to the dev
  clock's today, so it never goes stale. It covers every persona and state.
- Production is never seeded; the owner is bootstrapped by phone ([0035](0035-owner-bootstrapped-by-owner-phone.md)).

## Consequences

- Positive: one command to a known state; no way to seed production.
- Negative: remote dev databases (Neon preview branch) must be filled another way.

## Alternatives considered

- **Env-name check (`NODE_ENV`):** easy to get wrong; the host is what matters.
