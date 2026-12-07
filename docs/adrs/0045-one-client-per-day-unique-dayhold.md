# 0045. One client per day is enforced by a unique `dayHold` column

- Status: Accepted; partly superseded by [0083](0083-owner-booking-actions-and-closing-days.md)
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [architecture §5.2](../architecture.md#52-booking), [0005](0005-booking-rules-one-client-per-day.md), [0023](0023-app-review-demo-account.md)

## Context

Two clients booking the same day at the same moment must not both succeed, and
the PRD says this is enforced by the database. `prisma db push` cannot express a
partial unique index (`UNIQUE(date) WHERE status IN (...)`).

## Decision

- `Booking.dayHold String? @unique` equals `date` while the booking holds the day
  (`BOOKED`, `COMPLETED`) and is `null` once released (`CANCELLED`, `NO_SHOW`),
  and always `null` for demo users. A no-show frees the day so the record of
  it never blocks a rebooking. Postgres allows
  many nulls under a unique index.
- Only `src/lib/booking.ts` writes `status` and `dayHold`, together (`dayHoldFor`).
- A lost race surfaces as Prisma `P2002`, mapped to `409 day_taken`.
- An opt-in database test proves two concurrent inserts.

## Consequences

- Positive: the guarantee holds regardless of UI, client or race.
- Negative: a second write path to `status` could desynchronise `dayHold`; hence
  the single-writer rule.
- Follow-ups: none open; `dayHoldFor` has the test for each status.

## Alternatives considered

- **Check-then-insert in code:** racy.
- **Raw SQL partial index:** not managed by `db push`; drifts silently.
- **Serializable transactions:** heavier, and still needs retry handling.
