# 0054. One hourly cron tick runs every job that is due and not yet done

- Status: Accepted
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [architecture §6.2](../architecture.md#62-one-hourly-cron-idempotent-jobs), [0015](0015-nextjs-api-routes-on-vercel-pro.md), [0055](0055-idempotent-sends-via-notice.md)

## Context

Scheduled work: day-before reminders, the evening briefing, the unpaid nudge,
request deadlines, rate-limit cleanup. DST shifts the UTC hour at which a local
hour falls.

## Decision

- `vercel.json` declares one cron, `0 * * * *` → `GET /api/cron/tick`, with
  `Authorization: Bearer $CRON_SECRET`.
- The tick computes studio-local "now" and runs each job whose condition is
  **"hour ≥ X and not yet done"** (not "hour == X"), so a missed or late tick
  catches up and DST cannot skip a job.

## Consequences

- Positive: one entry point; DST-proof; testable locally with `curl` and the dev clock.
- Negative: up to an hour of latency for scheduled sends; needs Vercel Pro
  (which we are on).
- Fallback (Hobby only, not the plan): one daily run at `0 1 * * *` (01:00 UTC
  ≈ 20:00/21:00 New York), after every due hour; "due and not yet done" still
  sends any missed reminder while its booking is still in the future.

## Alternatives considered

- **A queue/worker service:** infrastructure for a handful of daily jobs.
- **One cron per job:** more config, same idempotency problem.
