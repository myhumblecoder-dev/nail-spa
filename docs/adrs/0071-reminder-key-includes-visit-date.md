# 0071. The reminder's idempotency key includes the visit date

- Status: Accepted; the reminder no longer carries the address (the key stands), amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md)
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [0055](0055-idempotent-sends-via-notice.md) (amends its reminder example), [0068](0068-address-never-shown-in-app.md), [architecture §6.2](../architecture.md#62-one-hourly-cron-idempotent-jobs)

## Context

[0055](0055-idempotent-sends-via-notice.md) keys every send by the event and
gives `reminder:<bookingId>` as the reminder's key. A client can move a visit
(`PATCH /bookings/[id]` keeps the same booking id). If the day-before reminder
for the old date has already gone out, a key of `reminder:<bookingId>` makes the
reminder for the new date a duplicate, so it is skipped. The reminder is the
only place the client learns the address ([0068](0068-address-never-shown-in-app.md)),
so a moved visit would arrive with no address at all.

## Decision

- The day-before reminder's key is **`reminder:<bookingId>:<date>`**, where
  `<date>` is the visit's studio date (`"YYYY-MM-DD"`) at send time.
- The event is "the reminder for this visit on this date": one reminder per
  booking per date. Moving a visit to a new date earns a fresh reminder with
  the address; a second tick for the same date is still `skipped`.
- Everything else in [0055](0055-idempotent-sends-via-notice.md) stands
  (claim-then-send, retries, other keys). Only its reminder example changes.

## Consequences

- Positive: a moved visit is always reminded, with the address, on the evening
  before its new date.
- Negative: a visit moved away and back to the same date after its reminder
  went out is not reminded again (the key already exists). Accepted: the client
  already has that text. Likewise a time-only change on the same date after the
  reminder is not re-reminded; the "Booking changed" text carries the new time.
- Follow-ups: S11.3 uses the new key and tests "moved after the reminder";
  architecture §6.2 shows the new key.

## Alternatives considered

- **Keep `reminder:<bookingId>` and delete the Notice on change:** loses the
  ledger's evidence and races with a running tick.
- **Cancel and rebook on change (new booking id):** changes the client's
  booking link and complicates "move keeps the old day until the new one
  succeeds".
- **Key by change count (`reminder:<bookingId>:<n>`):** a time-only change on
  the same date would send a second address text the client does not need.
