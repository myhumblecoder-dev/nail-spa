# 0083. Owner booking actions: one transition table, repeats are no-ops, closing a day shares a per-day lock with booking

- Status: Accepted; partly superseded by [0088](0088-clear-pause-timestamp-and-owner-clients-scope.md) (undoing a no-show after a clear-pause); client notices are pushes and in-app records, not texts, amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md)
- Date: 2026-12-01
- Deciders: Owner (BotGuild AI LLC; rulings on the no-show undo, "Former client", the 92-day range, paid only once the day has come, complete/no-show only after the start time, no "moved" after "cancelled"), orchestrator, server-engineer (S9.3)
- Supersedes: [0077](0077-client-booking-writes-keys-and-upcoming.md) in part (the client row lock is `FOR NO KEY UPDATE`, not `FOR UPDATE`; a change's notices are skipped when a later change has committed or the visit is no longer `BOOKED`, where 0077 had "every change gets exactly one text"), and [0045](0045-one-client-per-day-unique-dayhold.md) in part (an undone no-show is `COMPLETED` with `dayHold = null`, where 0045 had every `COMPLETED` visit holding its day). The rest of both stands.
- Related: [architecture §4](../architecture.md#4-api-surface), [§5.2](../architecture.md#52-booking), [0005](0005-booking-rules-one-client-per-day.md), [0006](0006-no-show-pause.md), [0045](0045-one-client-per-day-unique-dayhold.md), [0055](0055-idempotent-sends-via-notice.md), [0077](0077-client-booking-writes-keys-and-upcoming.md) (refines its lock mode and change-notice sends)

## Context

S9.3 gives Yoyo `PATCH owner/bookings/[id] {action}` and
`PUT/DELETE owner/closed-days/[date]`. The story says illegal transitions are
`409 bad_transition` and closing a held day is `409 day_has_booking`, but not
which transitions are legal, what a repeated tap does, or how a close and a
client's booking of the same day are kept from both passing their checks.
The S9.2 review also found that two quick changes by one client can send
their "changed" texts out of order, and that `FOR UPDATE` on the client row
is stronger than the job needs.

## Decision

- **One pure transition table, `ownerTransition` in `src/lib/booking.ts`.**
  Only a `BOOKED` visit gets an outcome. `cancel` while its date is today or
  later (a past unmarked visit is completed or missed, never cancelled);
  `complete` and `no_show` only once its **start time** has passed, in studio
  time (owner ruling: not merely its day). A settled visit (`COMPLETED`,
  `CANCELLED`, `NO_SHOW`) keeps its outcome: any other outcome is
  `409 bad_transition`, with one exception below. `paid` for a `BOOKED` or
  `COMPLETED` visit **whose day has come** (owner ruling: payment is in person,
  so no prepayment in v1); `unpaid` clears `paidAt` on any visit.
- **Undoing a mistaken no-show (owner ruling):** `complete` on a `NO_SHOW`
  visit sets it `COMPLETED`, takes the miss back off (`undoNoShow`:
  `noShowCount − 1`, never below 0) and lifts `bookingPaused` when the new
  count is below `noShowLimit` (it never pauses anyone). The day is **not**
  held again (`undoneNoShowState()`: `COMPLETED` with `dayHold = null`): the
  no-show released it, someone may have booked it since, and the visit is in
  the past. This is the one `COMPLETED` visit without a hold, a deliberate
  refinement of [0045](0045-one-client-per-day-unique-dayhold.md); like every
  status write it comes from `booking.ts`. Nothing is sent to the client. It
  runs under the client's row lock, so concurrent taps undo once: the second
  reads `COMPLETED` and is a no-op. No other outcome can be undone.
- **Asking for what a visit already is is a `200` no-op**, not a 409: no write,
  no count, no send. A double tap on "No-show" never counts two misses.
- **No-show** writes `NO_SHOW` through `holdState` (releasing the day) and the
  client's counts through `applyNoShow` ([0006](0006-no-show-pause.md)), in one
  transaction under the client's row lock. Only the miss that *newly* pauses
  the client sends the "we missed you" text, keyed
  `booking-paused:<bookingId>`.
- **Owner cancel** sets `CANCELLED`, `cancelledBy = OWNER`, `cancelledAt`, frees
  the day, and sends `booking_cancelled_by_owner` (text + push) keyed
  `booking-cancel:<id>`, the same key as a client cancel: a booking is
  cancelled at most once, by either side. No owner push: she did it.
- **Closing a day** is refused with `409 day_has_booking` while a `BOOKED`
  visit holds it. A `COMPLETED` visit doesn't block (she can close the rest of
  today). Re-closing replaces the note; reopening an open day is a `200`.
- **A per-day advisory lock** (`pg_advisory_xact_lock(hashtext('day:<date>'))`,
  `lockDay` in `bookingService.ts`) is taken by every client write before it
  reads the day's closed/held state, and by `closeDay` before it checks for a
  held booking. Without it a booking and a closing can each see the day free
  and both commit. Lock order is always client row, then day: no cycle.
- **The client row lock is `FOR NO KEY UPDATE`**, not `FOR UPDATE`: it still
  serialises one client's writes, and no longer blocks the `KEY SHARE` lock
  every `Booking` or `Notice` insert referencing that user takes. Owner
  actions take the same lock on the visit's client.
- **A change's notices go only if it is still the latest change and the
  visit is still `BOOKED`.** After the commit, `changeBooking` re-reads
  `changeCount` and `status`; if a later change has committed, this one sends
  nothing (the later one announces itself), and if the visit has been
  cancelled meanwhile it sends nothing either, so "moved" never follows
  "cancelled" (owner ruling). The last text a client and Yoyo get always
  matches the booking. This replaces 0077's "every change gets exactly one
  text": a superseded change gets none.
- **A paused client can cancel but not move a visit.** Cancelling only gives a
  day back; moving books a day, which `canBook` refuses while paused. Intended.
- **Owner responses use `ownerBookingDto`** (`dto.ts`): `{id, clientId,
  clientName, date, startMinute, serviceName, durationMinutes, priceCents,
  status, paidAt}`; a deleted account's past visit reads "Former client".
  The calendar and Today leave out the demo account's visits and cancelled
  ones; a day shows its holding visit, else its latest no-show.

## Consequences

- Positive: the legal moves are in one tested function; retries and double
  taps are harmless; a closed day can never end up with a booking on it.
- Negative: one more lock per booking write (an advisory lock, held for the
  transaction only). Only a no-show can be undone; a mistaken cancel or
  completion cannot.
- Negative: "COMPLETED holds its day" now has one exception (an undone
  no-show), so a reader can't assume every `COMPLETED` row has a `dayHold`.
- Follow-ups: clear-pause is S8's (`POST owner/clients/[id]/clear-pause`).

## Alternatives considered

- **409 for a repeated action:** makes a retried request look like an error to
  the app, and the client can't tell it apart from a real conflict.
- **Let a settled visit move freely between outcomes:** each move would need
  its own reversal of counts and holds; only the no-show undo was asked for.
- **A separate `undo` action for a no-show:** the owner ruled that "mark it
  done" is the natural correction, so `complete` on a `NO_SHOW` is the undo.
- **Re-hold the day on undo:** could fail with `P2002` if the day was rebooked,
  and protects nothing for a past visit.
- **Serializable isolation for close vs book:** heavier, and needs retry
  handling on every booking write.
- **Lock the `ClosedDay` row:** there is no row to lock until the day is closed.
