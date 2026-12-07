# 0120. An empty or unfitting menu is said plainly: `menuFits` for clients, `menuIssue` for Yoyo

- Status: Accepted
- Date: 2026-12-07
- Deciders: Orchestrator (issue #197, filed by the owner)
- Related: [0067](0067-booking-order-day-time-service.md), [0007](0007-today-is-not-bookable.md), [0019](0019-api-v1-contract-compatible-with-live-ios.md), [architecture §4](../architecture.md#4-api-surface), `src/lib/availability.ts` (`menuIssue`)

## Context

`datesFor` marks every date `closed` when no active service fits the day
(an empty menu, or every service longer than dayStart–dayEnd), so a client is
never offered a dead-end day (ADR 0067). Production starts with no services,
and TestFlight 1.0 (1) then told clients "Yoyo's fully booked for the next 4
weeks", which is untrue, while Yoyo's own calendar looked completely open and
nothing told her why nobody could book (#197). The apps need to tell "nothing
on the menu can be booked" apart from "every day is closed or taken", without
the live build breaking and without a client learning anything owner-only.

## Decision

- Days stay `closed` when nothing fits, as ADR 0067 has it; we add a signal
  beside them rather than a new day state, because build 1.0 (1) decodes
  `state` as a closed set.
- `GET /api/v1/availability` gains a top-level boolean **`menuFits`**: `false`
  exactly when no active service fits the day, i.e. exactly when `datesFor`
  closes every date for that reason. Clients get only the flag, never the
  reason. It says nothing a client couldn't already work out from
  `/services` and `/studio`, and nothing about who holds a day.
- `GET /api/v1/owner/today` and `GET /api/v1/owner/calendar` gain a top-level
  **`menuIssue`**: `"no_services"` (nothing active on the menu),
  `"none_fit_hours"` (active services exist, but none ends by close from any
  start) or `null`. Always present, so a prompt has one place to look.
- One pure rule, `menuIssue(services, settings)` in `availability.ts`, feeds
  `datesFor`, the client flag and the owner field, so they can't disagree.
- Both fields are additive; older builds ignore unknown keys (synthesised
  `Decodable`), so nothing they read changes.

## Consequences

- Positive: the client app can say Yoyo isn't taking bookings yet, and Yoyo's
  Today and Calendar can prompt her to add a service or fix one's length.
- Positive: the rule stays in one function, so the calendar, the flag and the
  owner prompt can't drift.
- Negative: the owner routes read the active menu on every load: one small
  query.
- Follow-ups: the iOS copy and prompts (#197, iOS half). A new
  `menuIssue` value would need the app to decode unknown values as a generic
  prompt, so the iOS model should do that from the start.

## Alternatives considered

- **A new day state (`"unavailable"`):** build 1.0 (1) decodes `state` into a
  fixed enum and would fail the whole calendar.
- **The flag on `/studio`:** the client loads it, but it would have to read the
  menu too, and the Book screen's empty state is driven by the dates it just
  fetched; one response answers both "which days" and "why none".
- **The reason for clients too:** harmless (derivable), but the client copy is
  the same for both reasons, so the flag is all it needs; less to keep stable.
