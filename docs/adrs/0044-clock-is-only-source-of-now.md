# 0044. The clock module is the only source of "now"

- Status: Accepted
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [architecture §14.5](../architecture.md#145-provider-seams-and-fakes), [local-testing §4](../local-testing.md#4-time-travel-and-cron-jobs), [0043](0043-studio-local-dates-and-minutes.md), [0057](0057-local-first-testing-with-fakes.md)

## Context

Reminders, the briefing, request deadlines and the booking window all depend
on the time. Testing them by waiting a day is not testing.

## Decision

- Rules in `src/lib` take `now` as a parameter; routes and the cron get it from
  `clock.now()` in `src/lib/clock.ts`.
- In development the clock can be set with `DEV_NOW` or `POST /api/dev/clock`
  (guarded like other dev tools; in memory, per process).

## Consequences

- Positive: every time rule is unit-testable and every scheduled job can be
  exercised end to end in minutes.
- Negative: a stray `new Date()` silently escapes the dev clock; reviewers watch
  for it.
- Follow-ups: `src/lib/apiAuth.ts` (copied from Roughly) checks session expiry
  with `new Date()`/`Date.now()`. The M1 story that creates `src/lib/clock.ts`
  must also switch `apiAuth.ts` to take "now" from it. Not changed before then.

## Alternatives considered

- **Fake timers in tests only:** doesn't help the end-to-end Simulator loop.
