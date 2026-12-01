# 0015. Backend: Next.js route handlers on Vercel Pro, one project with the website

- Status: Accepted
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [architecture §1](../architecture.md#1-system-overview), [architecture §4](../architecture.md#4-api-surface), [architecture §6.2](../architecture.md#62-one-hourly-cron-idempotent-jobs), [0019](0019-api-v1-contract-compatible-with-live-ios.md), [0054](0054-single-hourly-cron-tick.md)

## Context

The website and the iOS app need the same rules and data. Roughly runs on
Vercel; the team knows its deploys, env scoping and cron. Commercial use and an
hourly cron both require a paid plan.

## Decision

- One Next.js (App Router) project on Vercel serves the website, the JSON API
  `/api/v1/*`, web sign-in callbacks `/api/auth/*` and the cron route.
- **All mutations go through `/api/v1/*` route handlers; no Server Actions.**
  Server Components may read through the same `src/lib` query functions.
- All rules live in `src/lib` as pure, tested functions.
- **Vercel Pro** (hourly cron; required for commercial use).

## Consequences

- Positive: one deploy, one domain, first-party cookies, one authorization
  surface and one CSRF story for both clients.
- Negative: tied to Vercel; the web can't use Server Actions' conveniences.
- Follow-ups: we are on Pro and the hourly tick is the plan. Only if forced
  onto Hobby temporarily: schedule the same route daily at `0 1 * * *` (01:00
  UTC ≈ 20:00/21:00 New York, after every studio-local due hour); the tick
  catches up missed reminders while the booking is still in the future.

## Alternatives considered

- **Separate API service + SPA:** CORS, two deploys.
- **Server Actions for web + routes for iOS:** two write paths to keep in agreement.
- **Vercel Hobby:** daily cron only and not licensed for commercial use.
