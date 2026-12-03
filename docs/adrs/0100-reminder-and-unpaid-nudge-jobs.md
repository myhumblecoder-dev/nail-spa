# 0100. The evening jobs: tomorrow's reminder from 17:00, one unpaid nudge a day from 18:00, texted to Yoyo only when she has no device

- Status: Accepted
- Date: 2026-12-03
- Deciders: Server engineer (S11.3), orchestrator
- Related: [architecture §6.2](../architecture.md#62-one-hourly-cron-idempotent-jobs), [architecture §9](../architecture.md#9-notifications), [ux-design §4.9](../ux-design.md#49-venmo-pay-link), [ux-design §6.2](../ux-design.md#62-push), [0008](0008-payment-in-person-venmo-link.md), [0054](0054-single-hourly-cron-tick.md), [0055](0055-idempotent-sends-via-notice.md), [0068](0068-address-never-shown-in-app.md), [0071](0071-reminder-key-includes-visit-date.md), [0075](0075-notify-channels-retries-and-partial-delivery.md) (amends its owner text fallback list), [0098](0098-cron-tick-jobs-and-request-deadlines.md)

## Context

[0098](0098-cron-tick-jobs-and-request-deadlines.md) left the evening jobs to
S11.3: the day-before reminder ([0068](0068-address-never-shown-in-app.md),
keyed by [0071](0071-reminder-key-includes-visit-date.md)) and the 18:00 unpaid
nudge ([0008](0008-payment-in-person-venmo-link.md)). Which visits each one
covers, and how Yoyo hears about an unpaid visit when she has not installed the
app, were not written down. [0075](0075-notify-channels-retries-and-partial-delivery.md)
gives a text fallback to the request card and the briefing only, so an owner
with no device would never get the nudge at all.

## Decision

- **`reminders`** (`src/lib/jobs/reminders.ts`), due with `fromHour(17)`:
  every `BOOKED` visit dated tomorrow in studio time, whose client is `ACTIVE`
  and not the demo account, gets `notify(client, 'reminder')` under
  `reminder:<bookingId>:<date>`. The text (`reminderText`) is the only message
  with the address and arrival notes; the push says "The address is in your
  texts." and routes to `/bookings/<id>`. The job never reads the address:
  `notify` passes Settings to the copy builder. Keys already sent are counted
  `skipped` without a `notify` call (`owedKeys`); a failed one is retried by
  the next tick that evening. A visit booked for tomorrow after 17:00 is
  reminded on the next tick.
- **`unpaidNudge`** (`src/lib/jobs/unpaidNudge.ts`), due with `fromHour(18)`:
  today's visits of non-demo clients that `owesPayment` (the rule Today's
  "Needs you" and the client's Pay button use: `COMPLETED` and unpaid, or
  still `BOOKED` once its time has ended). If there are any, one notice a day
  under `unpaid:<today>`, naming the earliest visit's client (through
  `personName`, or "A client") and counting them all. Nothing unpaid claims
  nothing, so a visit marked completed later that evening is still nudged by
  a later tick. Earlier days' unpaid visits stay on Today's list; the nudge is
  about today only.
- **Channel:** the nudge is an owner push to `/owner/today`, and a text
  ("{Studio}: Payment. Did Kara pay today? Tap to mark it.") **only when Yoyo
  has no device**, the same fallback the request card and briefing have. This
  amends [0075](0075-notify-channels-retries-and-partial-delivery.md)'s list of
  owner alerts with a text fallback.
- **Words for more than one visit:** "Did Kara and 1 other pay today? Tap to
  mark them." One client per day (`dayHold`) makes this rare; the count is
  what was found, not assumed.

## Consequences

- Positive: a missed or late tick still sends both before midnight; a second
  tick reports `skipped`; a visit moved after its reminder is reminded for the
  new date; Yoyo hears about an unpaid visit whether or not she has the app.
- Positive: the address leaves the server in exactly one place, the reminder
  text. The `Notice` row holds no words, and the job logs only ids.
- Negative: a visit booked for tomorrow after 17:00 is reminded up to an hour
  later, not right after its confirmation (ux-design §8.5 suggests
  immediately; [0068](0068-address-never-shown-in-app.md) allows "the next
  tick"). A client who opted out of texts and has no device gets no reminder,
  and one with only a device gets a push that points at a text that never
  came.
- Negative: an unpaid visit Yoyo has not dealt with by midnight is nudged only
  that evening; afterwards it is on Today's list only.
- Follow-ups: S11.4 registers the briefing with `fromHour(19)`. An inline
  reminder after a late booking, if wanted, belongs in the booking service
  under the same key.

## Alternatives considered

- **Nudge push only, as architecture §6.2 had it:** an owner without the app
  would never be asked about payment, while the request card and briefing
  already fall back to a text.
- **One nudge per unpaid visit (`unpaid:<bookingId>`):** with one client a day
  it is the same message, and it would re-nudge old visits every evening.
- **Include earlier unpaid days in the nudge:** Today already lists them;
  repeating them nightly is nagging.
- **Remind every `BOOKED` visit regardless of client status:** removal and
  deletion already cancel visits; the status filter is a second guard so a
  removed person never gets the address.
