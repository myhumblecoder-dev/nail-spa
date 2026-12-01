# 0017. `prisma db push` in the production build only; schema changes additive

- Status: Accepted
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [architecture §8.5](../architecture.md#85-schema-changes-and-deploys), [AGENTS.md "Production is one push away"](../../AGENTS.md#production-is-one-push-away), [0016](0016-postgres-on-neon-with-prisma.md)

## Context

Roughly's 2026-08-26 incident: code that expected a new column deployed before
the column existed. Migrations add tooling and a directory to keep in order for
a schema that changes rarely.

## Decision

- No migrations directory. `scripts/vercel-build.mjs` runs
  `prisma db push --accept-data-loss` **only when `VERCEL_ENV === 'production'`**,
  before `next build`, so code and schema move together.
- **Schema changes must be additive.** A rename, drop or type change needs a
  written plan and the owner's OK before merging.
- Nobody runs `db push`, `db:reset` or `db:seed` against anything but the local
  Docker database without the owner's OK.

## Consequences

- Positive: no drift between code and schema; simple.
- Negative: `--accept-data-loss` means nothing stops a destructive change once
  merged; reviewers are the guard.

## Alternatives considered

- **Prisma Migrate:** safer for destructive changes, but more ceremony; revisit
  if a destructive change becomes necessary.
- **Manual `db push` after deploy:** reintroduces the Roughly incident.
- **Push on preview builds too:** previews would reshape whichever DB they see.
