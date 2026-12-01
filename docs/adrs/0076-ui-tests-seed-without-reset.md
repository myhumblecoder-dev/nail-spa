# 0076. The iOS UI-test harness seeds without a reset and runs its own server on a chosen port

- Status: Accepted
- Date: 2026-12-01
- Deciders: Orchestrator, ios-engineer (S4.2)
- Related: [architecture §14.8](../architecture.md#148-ios-tests), [local-testing.md §1](../local-testing.md#1-start-the-stack), [0057](0057-local-first-testing-with-fakes.md), [0059](0059-localhost-only-seed-fictional-numbers.md), [0060](0060-tdd-red-green-refactor.md)

## Context

Architecture §14.8 planned `scripts/ios-test.sh ui` to run `pnpm db:reset`
(`prisma db push --force-reset`, then seed) and `pnpm dev` on port 3000. Two
things make that unworkable as the default. Prisma refuses `--force-reset`
when it detects an AI agent unless a person consents, and agents must not set
`PRISMA_USER_CONSENT_FOR_DANGEROUS_AI_ACTION`; agents run this harness for
every iOS flow change. And several engineers (agents in worktrees, or the
owner) run local servers and tests at once, so port 3000 may be taken by a
server that is not this checkout's.

## Decision

- `scripts/ios-test.sh ui` prepares data with `pnpm db:push && pnpm db:seed`.
  The seed is idempotent and resets every persona and what it owns, so each
  run still starts from the same personas. `scripts/ios-test.sh ui --reset`
  runs `pnpm db:reset` instead, for a person who wants the schema wiped.
- The database is `DATABASE_URL` from the environment or `.env.local`, like
  every `pnpm db:*` script; the harness never names one. Concurrent runs
  point their `.env.local` at their own database on the shared Postgres.
- Postgres is started (`docker compose -p nail-spa up -d --wait db`) only when
  nothing listens on `localhost:5433`.
- The harness starts its own `next dev` with `DEV_AUTH=1` on
  `NAILSPA_UI_PORT` (default 3000) and stops it on exit. If that port is
  taken it stops before seeding, says so and suggests another port; it never
  tests against, or stops, a server it did not start.
- The UI tests launch the app with `-APIBaseURL <that server>`, which the
  harness passes as `TEST_RUNNER_NAILSPA_API_BASE_URL`.

## Consequences

- Positive: agents can run the UI smoke tests unattended; parallel runs each
  take their own port and database and cannot test each other's server.
- Negative: a schema change that `db push` cannot apply without data loss
  stops the run; the person then runs `ui --reset` (or `pnpm db:reset`).
  Rows created outside the seed by real sign-ins survive between runs (the
  seed leaves them alone by design).
- Follow-ups: revisit if a UI test starts depending on a row the seed does not
  own.

## Alternatives considered

- **Always `db:reset`:** blocked for agents by Prisma's consent check; working
  around that check is forbidden.
- **Fixed port 3000 with no override:** fails whenever another checkout's
  server is running, which is the normal case with parallel engineers.
- **Pick the next free port silently:** works, but two parallel runs then
  race for ports, and the port in use is invisible to whoever reads the log;
  an explicit `NAILSPA_UI_PORT` is predictable.
- **Reuse whatever answers on the port:** it may be another branch's server
  with another schema or database, so a pass would prove nothing about this
  branch.
