# 0117. A Notice stores what it sends, and the cron tick resends failed and stuck notices

- Status: Accepted
- Date: 2026-12-05
- Deciders: Orchestrator, server engineer (issue #170)
- Related: amends [0055](0055-idempotent-sends-via-notice.md), [0075](0075-notify-channels-retries-and-partial-delivery.md) and [0114](0114-client-reports-emailed-to-the-developer.md); [0054](0054-single-hourly-cron-tick.md), [0068](0068-address-never-shown-in-app.md), [0098](0098-cron-tick-jobs-and-request-deadlines.md), [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md), [0112](0112-apns-host-per-token-payload-contract-and-build-check.md), [architecture §6.2](../architecture.md#62-one-hourly-cron-idempotent-jobs), [§9](../architecture.md#9-notifications), [§14.5](../architecture.md#145-provider-seams-and-fakes), [§14.7](../architecture.md#147-cron-locally)

## Context

A `Notice` row held only its key, so nothing could resend it from the row
([0075](0075-notify-channels-retries-and-partial-delivery.md)). Scheduled
jobs retried by running again, but an inline send (a booking confirmation,
a message push, the developer's report email) that failed stayed `failed`
until the same event happened again, which for most never does. A row left
`claimed` by a function that died was never sent at all
([0055](0055-idempotent-sends-via-notice.md) accepted that). For the report
email ([0114](0114-client-reports-emailed-to-the-developer.md)) that means
a report can silently reach nobody. 0075 rejected storing the message
because the reminder's text then held the address; since
[0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md) no push, record
line or email carries the address, so that objection is gone.

## Decision

- **A Notice stores its payload.** One additive column, `Notice.payload Json?`,
  written with the claim: for `notify()` the recipient's user id, the event,
  the rendered push (`title`, `body`, `route`, `collapseId`) and the record
  line; for an email its `to`, `subject` and `text`. It is what the first
  attempt built, so a resend says the same words. It never holds the
  address: nothing it is built from carries it, and a test renders every
  event with an address in the settings and checks the stored payload. The
  payload is cleared when the row is `sent` or given up (in the same update
  that spends the last attempt), so only a send still owed keeps a copy of a
  name or a message, for at most a few ticks.
- **Only an allowlist of inline sends is ever resent by the tick**
  (`TICK_RESENT_EVENTS` in `notices.ts`); `claim` stores a payload for
  nothing else, so nothing else is ever due:
  - booking notices to the client and to Yoyo: `booking-confirm`,
    `booking-change`, `booking-cancel`, `booking-paused`,
    `owner-new-booking`, `owner-booking-moved`, `owner-booking-cancelled`;
  - `owner-new-member`, `request-approved`, Yoyo's `request-declined`,
    `message` (either side's), and the developer's `report-email`.
  
  **Job-owned keys are never touched:** `reminder`, `briefing`, `unpaid`,
  `request-card`, `vouch-ask` and the cron's `request-declined` (sent with
  `tickRetry: false`, as it shares its key with Yoyo's). Their jobs already
  re-check what is due and retry under the same key. A job-owned row stuck
  in `claimed` is only marked `failed`, so its own job decides whether it is
  still owed. `apple-revoke` is not a send, and an unknown key is never
  resent.
- **A resend must still be true** (`noticeTruth.ts`). A stored push says
  what was true when it was built; replayed later it can be wrong, and on the
  phone the newest notice wins. Before resending, the sweep checks the event
  against current data:
  - a confirmation (`booking-confirm`, `owner-new-booking`): the booking is
    still `BOOKED` and has not been changed since (its day or time may
    differ now, and the change notice said so);
  - a change (`booking-change:<id>:<n>`, `owner-booking-moved`): still
    `BOOKED`, and `n` is the booking's latest change (`changeCount`);
  - a cancellation: still `CANCELLED`;
  - each of those only before the visit starts (studio time);
  - `booking-paused`: the no-show stands and the client is still paused;
  - `request-approved`: the request is `APPROVED` and the requester `ACTIVE`;
    Yoyo's `request-declined`: `DECLINED` and the requester still `PENDING`;
  - `owner-new-member`: the invite's member is still `ACTIVE`;
  - `message`: the message still exists (a deletion wipes the thread);
  - `report-email`: always still owed. It is the developer's only trace once
    a deletion takes the report with it (0114).
  
  A notice that fails its check is **given up quietly**: spent at once,
  payload cleared, `lastError` the fixed reason (`stale: booking changed
  again since`), and one `console.info` with ids and the reason. It is by
  design, not a fault, so it is not the loud give-up line.
- **An age cap for everything:** nothing older than 3 hours
  (`MAX_RESEND_AGE_MS`, from `createdAt`) is resent. Three hours, not two,
  because a send that fails just inside one tick's backoff has its third try
  a little over two hours later at an hourly tick. A row past the cap is
  given up quietly, except a report email, which is given up loudly.
- **A time budget:** the sweep stops taking new rows after 30 s of wall
  clock (`RETRY_BUDGET_MS`) in one tick, so slow providers (10 s timeouts)
  can't run the tick out of time. The rest wait for the next tick.
- **The tick resends.** A `noticeRetry` job, registered last in the one
  hourly tick (no new cron), takes up to 20 rows a tick, oldest first:
  - `failed` rows with attempts left and a payload, once 5 minutes have
    passed since their last attempt (`RETRY_BACKOFF_MS`);
  - rows `claimed` for over 10 minutes (`STUCK_AFTER_MS`), whose run died.
  Each is taken by one conditional update (`retake`): a failed row as
  `claim` takes it back; a stuck row only if its `updatedAt` is still the
  one read, so of two ticks, or a tick and a job, exactly one wins. A stuck
  row's lost attempt is counted, so a send that keeps dying still runs out.
  A stuck row with no payload (job-owned, or written before this ADR) is only
  marked `failed`, for the job that owns its key. The resend goes through the same
  channel code (`resendNotice` in `notify.ts`, `resendEmail` in `email.ts`)
  under the same key, owing only what the row still owes (0075), to the
  devices and thread the person has *now*.
- **A stuck send may already have gone out**, so a resend of it must show
  once: the record line is unique per key (`Message.noticeKey`); the email
  carries the key as Resend's `Idempotency-Key`; and every push now carries
  its key as `apns-collapse-id` ([0112](0112-apns-host-per-token-payload-contract-and-build-check.md)
  already sends `collapseId` as that header), so a second delivery replaces
  the first on the phone instead of adding one.
- **Giving up is loud and once.** The attempt that spends a row's last try
  (`MAX_ATTEMPTS`, 3) logs one `console.error` with the notice id, its key
  (the event and its ids) and channel, never the error text or the message.
  A report email reads `[notices] REPORT EMAIL GIVEN UP: notice … (report-email:…)`,
  so it can be found in Vercel's log. A payload that can't be read is given
  up at once, loudly. Every key fits Apple's 64-byte collapse-id limit with
  cuid-length ids (a test checks each builder). The unused `message-report`
  builder is gone; nothing has sent it since 0115.
- **The report email goes out after the response.** `POST /api/v1/reports`
  hands the email to `after()`, so a slow email service never holds the
  answer (Resend's timeout is 10 s). The report row is still written first;
  the ledger semantics are unchanged: one email per report key, a repeat
  report still retries a failed one, and a function that dies after the
  claim leaves a stuck row the tick resends.
- **Local failures to watch it with:** the fake push token
  `FAKE_PUSH_FAILING_TOKEN` (`fa11` × 16) fails every send without being
  unregistered, and `FAKE_EMAIL_FAIL=1` makes the fake email refuse every
  send (§14.5, local-testing §4).

## Consequences

- Positive: no notice is lost silently. A failed or stuck inline push,
  record line or report email is resent within about an hour and a half,
  given up quietly because it is no longer true, or given up with one line
  in the log.
- Positive: inline sends get the same retries scheduled jobs always had,
  without each caller knowing how to rebuild its data, and never one that
  is no longer true.
- Negative: each resendable event needs its "still true" check in
  `noticeTruth.ts`. A new inline event is not resent until it is added to
  the allowlist with a check; leaving it off is the safe default.
- Negative: a confirmation that failed and was then changed is never
  resent, even if the client never heard of the booking; the change notice
  (with its own retries) is what tells them.
- Negative: a person's name and a message's words now sit in a `Notice` row
  until it is sent or given up (hours at most). Account deletion does not
  clear another row's payload; the row is given up or sent by later ticks
  (a deleted recipient has no devices or thread, so it fails out).
- Negative: re-claiming a stuck row trades 0055's "a missing notice beats a
  duplicate" for "a notice is never silently missing". The collapse id, the
  unique line and the email's idempotency key keep the duplicate invisible;
  a push resent past APNs' own collapse window could in theory show twice.
- Negative: `updatedAt` is written with the wall clock and the tick compares
  it with `clock.now()`. In production they are the same; locally, moving
  the dev clock forward makes rows due sooner, which is how the retry is
  watched (local-testing §4).
- Follow-ups: a daily health summary could read `retryable()`; not needed
  while give-ups are logged.

## Alternatives considered

- **Resend only the kinds that can be rebuilt from their key, give up the
  rest:** each event would need a loader from its key back to its data, and
  some (`message:<id>` to the owner, `owner-new-member`) would need data
  that has since changed. More code, and the words could differ from the
  first attempt's. Rejected.
- **Store the event's data and re-render at resend:** smaller rows, but the
  words change if `copy.ts` or a name changes in between, and the address
  check would have to cover every renderer twice. Rejected for the rendered
  message.
- **Resend every stored row without checking it still holds:** puts wrong
  notices on the phone: a reminder for a cancelled visit, "moved to
  Thursday" after a later move to Friday (review of #177). Rejected for
  the allowlist and its checks.
- **The tick also resends job-owned keys:** their jobs already re-check
  what is due and retry; a second path would bypass those checks. Rejected.
- **A second cron for retries:** the hourly tick already runs every hour and
  Vercel plans limit crons. Rejected.
- **A daily health email instead of retries:** tells someone after the fact
  and still needs a person to resend. Rejected; the give-up log covers what
  retries can't.
