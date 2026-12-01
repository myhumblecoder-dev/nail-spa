# 0085. Owner settings and menu edits are validated up front and never move or cancel a booking

- Status: Accepted
- Date: 2026-12-01
- Deciders: Orchestrator, server-engineer (S9.4)
- Related: [architecture §4](../architecture.md#4-api-surface), [§5.2](../architecture.md#52-booking), [0005](0005-booking-rules-one-client-per-day.md), [0007](0007-today-is-not-bookable.md), [0034](0034-versioned-terms-acceptance.md), [0046](0046-booking-snapshots-price-and-service.md), [0067](0067-booking-order-day-time-service.md)

## Context

S9.4 lets Yoyo edit her hours, start-time step, booking window, menu and
terms (`PATCH owner/settings`, `POST/PATCH owner/services`). Two questions
the story leaves open: what happens to visits already booked when the rules
they were booked under change, and how to stop an edit from leaving the
calendar with nothing bookable. `startTimes` also loops forever on a
non-positive step, so the bounds are a correctness matter, not only taste.

## Decision

- **Edits are checked before anything is written**, and a refused edit
  writes nothing (`400 invalid_settings` / `invalid_service`, with a
  message Yoyo can read):
  - hours on the quarter hour, `dayStartMinute < dayEndMinute`, step ∈
    {15, 30, 60}, window 1–90 days, maxUpcoming 1–3, noShowLimit 1–5,
    inviteTtlDays 1–30, requestTimeoutHours 1–168, phrase 3–60 characters
    after trimming, studio terms non-blank after trimming (owner ruling);
    timezone accepted only unchanged; `termsVersion` and unknown fields
    refused, so a PATCH carries only the fields being changed;
  - a service's duration is a positive multiple of 15, its price ≥ 0;
  - **every active service fits the working day** (`durationMinutes ≤
    dayEndMinute − dayStartMinute`). Settings refuse hours shorter than the
    longest active service, and the menu refuses an active service (new,
    lengthened or switched back on) longer than the day. Without this the
    service would have no start time, and an all-too-long menu would close
    every day ([0067](0067-booking-order-day-time-service.md)).
  - **The check and the write are one transaction under the Settings row
    lock** (`SELECT … FROM "Settings" WHERE id = 1 FOR UPDATE`), taken
    first by every settings PATCH and every menu POST/PATCH. Otherwise a
    shorter day and a longer service, each valid against what the other
    read, could both commit.
- **Existing bookings are never moved or cancelled by these edits.** A
  visit booked before a change of hours, step or window keeps its date and
  start, even if the new rules would not offer it; Yoyo cancels it herself
  if she wants it gone (that path notifies the client). New bookings and
  client changes follow the new rules.
- **Deactivating a service with future bookings is allowed.** Its bookings
  stay `BOOKED` with their snapshot name, length and price
  ([0046](0046-booking-snapshots-price-and-service.md)); the service just
  stops being offered. A client changing such a visit's day or time keeps
  the service; switching to another service needs an active one.
- New `studioTerms` (a different text) bump `termsVersion` in the same
  update ([0034](0034-versioned-terms-acceptance.md)); saving the same text
  does not. The comparison is with the row read under the lock, so
  concurrent PATCHes of the same new text bump once, and a late PATCH
  carrying older text is a change that bumps, never a silent revert.

## Consequences

- Positive: no edit can leave the menu or the calendar in a dead end, and no
  client loses a visit without Yoyo deciding it and the client being told.
- Negative: after shortening her hours Yoyo may still have a visit outside
  them; the calendar shows it, and handling it is hers.
- Follow-ups: if Yoyo wants a warning ("2 upcoming visits fall outside the
  new hours"), add it to the PATCH response as a new field.

## Alternatives considered

- **Refuse an hours change while any upcoming booking falls outside it:**
  blocks a legitimate change behind visits Yoyo already plans to keep.
- **Cancel or move the affected bookings automatically:** a silent change to
  someone's appointment, which architecture §5.2 rules out.
- **Refuse deactivating a service with future bookings:** forces Yoyo to
  cancel visits she is happy to do just to stop offering the service.
