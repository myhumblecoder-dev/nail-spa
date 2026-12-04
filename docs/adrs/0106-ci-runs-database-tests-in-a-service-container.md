# 0106. CI runs the database tests against a throwaway Postgres service container

- Status: Accepted
- Date: 2026-12-03
- Deciders: server-engineer (issue #129), orchestrator
- Related: [0062](0062-ci-split-server-and-ios.md) (amends: `ci.yml` gains a second job), [0017](0017-db-push-guarded-to-production-additive-only.md), [0057](0057-local-first-testing-with-fakes.md), [0059](0059-localhost-only-seed-fictional-numbers.md), [architecture §11](../architecture.md#11-testing), [AGENTS.md "Who may merge"](../../AGENTS.md#who-may-merge)

## Context

`ci.yml` ran only `pnpm exec vitest run`, which excludes `*.db.test.ts`. Every
Postgres-backed test (the `dayHold` index, booking races, owner bootstrap, the
phone-claim lock, the cron jobs, reminders, the briefing) ran only on
engineers' and reviewers' machines, so a PR could break them and still be
"CI green" (issue #129, found in the #126 review). 0062 left the database out
because macOS runners have no Docker; Linux runners do, and GitHub Actions
service containers give each job its own Postgres.

## Decision

- `ci.yml` has a second job, **`db`** (check name `CI / db`), with the same
  triggers, path filters and concurrency group as `server`. It runs on
  `ubuntu-latest` with a `postgres` service container of docker-compose's major
  version (16) and a `pg_isready` healthcheck, then `pnpm db:push`,
  `pnpm db:seed`, `pnpm test:db`.
- **Only the service container is reachable.** `DATABASE_URL` is a literal
  `localhost` URL in the workflow; the job references no `secrets.*` or
  `vars.*`, and no Vercel or Neon URL. A step checks the URL with
  `assertLocalDatabase` before `prisma db push` (which has no guard of its
  own); the seed and `pnpm test:db` check it again (0059). Plain `db push` on
  an empty database: `--accept-data-loss` stays in the production build only
  (0017).
- Every other variable the tests read is a dummy, CI-only value written in
  the workflow (`IDENTITY_HMAC_KEY`, `AUTH_SECRET`, `CRON_SECRET`, `LINK_BASE`,
  `APP_URL`). `DEV_AUTH=1` is set because the tests move the clock with
  `setNow()`, which only `devToolsEnabled()` honours; vitest runs with
  `NODE_ENV=test` and the job starts no server. Providers are the fakes.
- A separate job, not steps in `server`: the two run in parallel, and a red
  `db` names the failure without reading the log.
- "CI is green" (AGENTS.md "Who may merge") includes `db`.

## Consequences

- Positive: the invariants only a real database proves are checked on every
  server PR, and a lock or index removed by mistake turns CI red (the
  double-submitted phone claim test in `accountLink.db.test.ts` fails without
  `CLAIM_LOCK`).
- Negative: one more Linux job per server change (about two minutes).
- Follow-ups: if the org moves to GitHub Team and adds required checks
  (architecture §12), `CI / db` is one of them, behind the same skip-safe gate.

## Alternatives considered

- **Steps in the `server` job:** one runner, but serial, and a failure reads
  as "server" either way.
- **A hosted database (a Neon branch) for CI:** needs a secret, and puts a
  `db push` one variable away from a real database. The point of 0059 is
  that nothing but localhost is ever pushed or seeded.
- **A separate workflow file:** duplicates the triggers and path filters
  0062 keeps in one place.
