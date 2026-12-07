# 0100. The evening jobs: tomorrow's reminder from 17:00 (inline for a visit booked or moved onto tomorrow after that), one unpaid nudge a day from 18:00, texted to Yoyo only when she has no device

- Status: Accepted; request card text amended by [0108](0108-request-card-text-in-its-own-words.md); no texts: the reminder push says "The address is in the app." and the unpaid nudge has no text fallback, amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md)
- Date: 2026-12-03
- Deciders: Server engineer (S11.3), orchestrator
- Related: [architecture §6.2](../architecture.md#62-one-hourly-cron-idempotent-jobs), [architecture §9](../architecture.md#9-notifications), [ux-design §4.9](../ux-design.md#49-venmo-pay-link), [ux-design §6.2](../ux-design.md#62-push), [0008](0008-payment-in-person-venmo-link.md), [0054](0054-single-hourly-cron-tick.md), [0055](0055-idempotent-sends-via-notice.md), [0068](0068-address-never-shown-in-app.md) (amends its reminder push wording), [0071](0071-reminder-key-includes-visit-date.md), [0075](0075-notify-channels-retries-and-partial-delivery.md) (amends its owner text fallback list), [0098](0098-cron-tick-jobs-and-request-deadlines.md)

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
  the next tick that evening.
- **Inline reminder for a late booking or move.** When a client books or moves
  a visit onto tomorrow at or after 17:00 studio time, the booking service
  sends the reminder right after the confirmation or "changed" text, under the
  same `reminder:<bookingId>:<date>` key (`reminderDueNow`, `sendReminder` in
  `src/lib/jobs/reminders.ts`), so a later tick that evening reports it
  `skipped`. The tick alone is not enough: a visit booked at 23:30 for tomorrow
  comes after the evening's last tick, and from 17:00 tomorrow the job asks
  about the day after, so it would never be reminded. Not for the demo
  account, and not for a change a later change has overtaken or a visit
  cancelled before the sends ran (the booking service's existing checks).
  There is no owner create or move in v1; if one is added it calls the same
  helper.
- **Reminder push wording is decided after the text attempt.** `notify` sends
  the text before the push and builds the push with
  `{textDelivered}`: true when the text went out on this send, or on an earlier
  attempt (a re-claimed row that no longer owes the text, for a number that
  can still be texted). **Owner decision:** when the text was delivered the
  push reads "See you tomorrow: {time} · {service}. The address is in your
  texts."; when it was not (opted out, no phone, a STOP reply reported on this
  send, or the send failed) it reads "See you tomorrow: {time} · {service}.
  Message {owner} for the address." Same route (`/bookings/<id>`); neither
  ever carries the address.
- **`unpaidNudge`** (`src/lib/jobs/unpaidNudge.ts`), due with `fromHour(18)`:
  today's visits of non-demo clients that `owesPayment` (the rule Today's
  "Needs you" and the client's Pay button use: `COMPLETED` and unpaid, or
  still `BOOKED` once its time has ended). If there are any, one notice a day
  under `unpaid:<today>`, naming the earliest visit's client (through
  `personName`, or "A client") and counting them all. Nothing unpaid claims
  nothing, so a visit marked completed later that evening is still nudged by
  a later tick. Earlier days' unpaid visits stay on Today's list; the nudge is
  about today only.
- **Channel:** the nudge is an owner push to `/owner/today`, and a text **only
  when Yoyo has no device**, the same fallback the request card and briefing
  have. This amends [0075](0075-notify-channels-retries-and-partial-delivery.md)'s
  list of owner alerts with a text fallback. The text has its own words
  (`unpaidNudgeText`): "{Studio}: did Kara pay today? If so, mark it paid in
  the app." A text has nothing to tap, so the push's "Tap to mark it" is not
  reused (0075's "push title and body behind the studio name" stays for the
  request card and briefing).
- **Words for more than one visit:** "Did Kara and 1 other pay today? Tap to
  mark them." One client per day (`dayHold`) makes this rare; the count is
  what was found, not assumed.

## Consequences

- Positive: a missed or late tick still sends both before midnight; a second
  tick reports `skipped`; a visit moved after its reminder is reminded for the
  new date; Yoyo hears about an unpaid visit whether or not she has the app.
- Positive: the address leaves the server in exactly one place, the reminder
  text. The `Notice` row holds no words, and the job logs only ids.
- Positive: a visit booked or moved onto tomorrow after 17:00 gets the
  address straight after its confirmation (ux-design §8.5), whatever the time.
- Negative: a reminder whose 23:00 send fails, or an evening whose ticks are
  all missed after 17:00, is not retried after midnight: the next morning the
  visit is "today" and the job asks about tomorrow. Each needs a failure on
  the evening's last tick, and the failure is visible in the ledger.
- Positive: a client whose reminder text did not arrive is never told the
  address is in their texts; the push tells them to message the owner.
- Negative: a client who opted out of texts and has no device gets no
  reminder at all. One whose text failed is told to message the owner even if
  the next tick's retry then delivers the text.
- Negative: an unpaid visit Yoyo has not dealt with by midnight is nudged only
  that evening; afterwards it is on Today's list only.
- Follow-ups: S11.4 registers the briefing with `fromHour(19)`.

## Alternatives considered

- **Nudge push only, as architecture §6.2 had it:** an owner without the app
  would never be asked about payment, while the request card and briefing
  already fall back to a text.
- **One nudge per unpaid visit (`unpaid:<bookingId>`):** with one client a day
  it is the same message, and it would re-nudge old visits every evening.
- **Opted-out client: the same push plus an owner alert ("Kara has texts off
  and needs the address")**, or **leave the push as it is**: the owner chose
  the client-facing wording instead; the first adds an alert Yoyo must act on,
  the second points at a text that never came.
- **Leave a late booking to the next tick** (this ADR as first drafted):
  after the evening's last tick, there is no next tick that reminds it.
- **Let the tick also remind today's visits in the small hours:** the text
  says "see you tomorrow", and a 3 a.m. text with the address helps no one.
- **Include earlier unpaid days in the nudge:** Today already lists them;
  repeating them nightly is nagging.
- **Remind every `BOOKED` visit regardless of client status:** removal and
  deletion already cancel visits; the status filter is a second guard so a
  removed person never gets the address.
