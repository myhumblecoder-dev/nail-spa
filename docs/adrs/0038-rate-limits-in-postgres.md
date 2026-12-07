# 0038. Rate limits as fixed windows in Postgres

- Status: Accepted
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [architecture §8.1](../architecture.md#81-rate-limits-postgres-fixed-windows-srclibratelimitts), [0016](0016-postgres-on-neon-with-prisma.md), [0054](0054-single-hourly-cron-tick.md)

## Context

Code sends and invite texts cost money (SMS pumping); phrase guesses must be
slowed. Volumes are tiny.

## Decision

- `src/lib/rateLimit.ts` counts fixed windows in the `RateLimit` table keyed by
  purpose and user, phone HMAC or IP (`x-forwarded-for` first hop). Limits per
  key are in architecture §8.1.
- When a join-request limit is hit the answer is still `202`; other limits
  answer `429` without revealing whose number or what matched.
- The hourly cron deletes old windows.

## Consequences

- Positive: no Redis or extra vendor.
- Negative: a DB write per limited request; fixed windows allow bursts at edges.

## Alternatives considered

- **Upstash Redis / Vercel KV:** another service for a handful of counters.
- **In-memory limits:** useless across serverless instances.
