# 0077. Client booking writes: a change count names each change, sends follow the commit, upcoming starts today

- Status: Accepted; partly superseded by [0083](0083-owner-booking-actions-and-closing-days.md); client notices are pushes and in-app records, not texts, amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md)
- Date: 2026-12-01
- Deciders: Orchestrator, server-engineer (S9.2)
- Related: [architecture §5.2](../architecture.md#52-booking), [§6.2](../architecture.md#62-one-hourly-cron-idempotent-jobs), [0005](0005-booking-rules-one-client-per-day.md), [0045](0045-one-client-per-day-unique-dayhold.md), [0055](0055-idempotent-sends-via-notice.md), [0071](0071-reminder-key-includes-visit-date.md), [0075](0075-notify-channels-retries-and-partial-delivery.md)

## Context

S9.2 builds `POST /bookings`, `PATCH` and `DELETE /bookings/[id]`. Each sends
a text to the client and a push to Yoyo, and every send needs a key naming
the event ([0055](0055-idempotent-sends-via-notice.md)). A booking is
confirmed and cancelled at most once, so its id names those events; but a
visit can be changed many times, and each change deserves one "Booking
changed" text. The spec names that key `booking-change:<id>:<n>` without
saying where `n` comes from. The per-client rules also need a precise
"upcoming" for `maxUpcoming`.

## Decision

- **`Booking.changeCount Int @default(0)`** (additive). A client change
  increments it in the same update that moves the visit; the new value is the
  `n` in `booking-change:<id>:<n>` and `owner-booking-moved:<id>:<n>`. A
  `PATCH` to exactly what the booking already is writes and sends nothing.
- **Owner alerts have their own keys**: `owner-new-booking:<id>`,
  `owner-booking-moved:<id>:<n>`, `owner-booking-cancelled:<id>`, beside the
  client's `booking-confirm:<id>`, `booking-change:<id>:<n>`,
  `booking-cancel:<id>` (`noticeKey` in `src/lib/notices.ts`).
- **Sends happen after the transaction commits**, never inside it, and a
  throw from a send is logged, not turned into an error response: the booking
  already exists.
- **Upcoming = `BOOKED` with `date >= today`** (studio-local). Today's visit
  still counts until Yoyo marks it, so "one visit at a time" holds on the day.
- **Writes run in one interactive transaction that starts with
  `SELECT … FOR UPDATE` on the client's `User` row**, then reads the client,
  service, closed day and day hold; `status` and `dayHold` are written only as
  `booking.holdState()` returns them. A `P2002` on `dayHold` is
  `409 day_taken` ("Someone just booked that day. Pick another?").
- **Error codes beyond the story's mapping:** `404 not_found` for a booking
  that is missing or not the caller's (the same answer for both);
  `409 not_changeable` for a cancelled, completed or past visit (same-day stays
  `409 same_day_change`); `400 service_unavailable` for an unknown or retired
  service; `400 invalid_body` for a body that is not a booking. Each carries a
  `message`.
- **The booking API sends no reminder itself.** A booking for tomorrow made
  after 17:00 must get its reminder immediately after the confirmation
  (ux §8.5, owner ruling); that is S11.3's job, not this API's.

## Consequences

- Positive: every change gets exactly one text however often the request is
  retried; the ledger shows which change each text belongs to.
- Negative: one more column on `Booking`. Seeded bookings have fixed ids, so
  the seed deletes the Notice rows that name them; otherwise a re-seed would
  leave their change/cancel texts reading as `duplicate`. Real booking ids are
  never reused.
- Follow-ups: S11.3 sends the reminder for a booking for tomorrow made after
  17:00 immediately after its confirmation (ux §8.5), not on the next tick.

## Alternatives considered

- **Count earlier `booking-change:<id>:*` Notice rows for `n`:** notices are
  written after the commit, so two quick changes could both read the same `n`
  and the second text would be skipped as a duplicate.
- **Key by `updatedAt`:** unique, but unreadable in the ledger and changes when
  Yoyo edits the booking for other reasons.
- **Key by the new date and time:** moving away and back would be a duplicate,
  and the client would get no text for it.
- **Upcoming = `date > today`:** lets a client book a second visit on the
  morning of the first, against "one visit at a time".
