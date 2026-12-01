# 0016. Postgres on Neon via the Vercel Marketplace, with Prisma

- Status: Accepted
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [architecture §1](../architecture.md#1-system-overview), [architecture Environments](../architecture.md#environments), [0017](0017-db-push-guarded-to-production-additive-only.md), [0018](0018-previews-use-separate-neon-branch-database.md)

## Context

The data is small and relational (members, invites, bookings) and needs a real
unique index for the one-client-per-day guarantee. Roughly uses Postgres +
Prisma on Vercel.

## Decision

- **Postgres on Neon**, provisioned through the Vercel Marketplace integration.
- **Prisma 6** as the ORM; schema in `prisma/schema.prisma`, each model
  commented with why.
- Local development uses Docker Postgres on `localhost:5433`.
- Rate limits and the send ledger also live in Postgres (no Redis).

## Consequences

- Positive: Roughly's known stack; Neon branches give previews a cheap
  separate database; one bill through Vercel.
- Negative: Prisma under `db push` cannot express CHECK constraints or partial
  indexes; such invariants live in `src/lib` with tests.

## Alternatives considered

- **Supabase / Firebase:** a second platform to learn; Firebase lacks the
  relational unique-index guarantee we rely on.
- **SQLite / Turso:** less familiar, weaker fit with Vercel's integrations.
