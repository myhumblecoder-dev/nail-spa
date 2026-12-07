# 0067. Booking order: day, then time, then service

- Status: Accepted
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [ux-design §4.4](../ux-design.md#44-booking), [PRD §3](../PRD.md#3-goals-and-non-goals), [0005](0005-booking-rules-one-client-per-day.md)

## Context

With one client a day, the scarce thing is the day. The PRD's flow is "pick a
day, a time, a service, confirm" in under a minute.

## Decision

- One progressive screen: **Day** (28-day calendar, closed/taken days dimmed
  with a reason) → **Start time** (chips where at least the shortest active
  service ends by close) → **Service** (picker; services too long for the chosen
  time disabled with a reason) → **Confirm**.
- Changing the time keeps the service if it still fits, else clears it.
- The server re-checks everything on Book.
- The API follows the same order:
  `GET /api/v1/availability?from&to` returns the bookable dates (tomorrow →
  window end); `GET /api/v1/availability/<date>` returns that day's start
  times, each listing the active service ids that fit (end by close). The
  client shows a time if any service fits and disables services not listed for
  the chosen time. See [architecture §4](../architecture.md#4-api-surface).

## Consequences

- Positive: the scarce choice first; fewer dead ends.
- Negative: two availability calls instead of one (dates, then the chosen
  day); each is small.

## Alternatives considered

- **Service first:** a common salon pattern, but leads to "no days fit" dead ends.
