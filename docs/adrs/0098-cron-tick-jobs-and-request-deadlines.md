# 0098. The cron tick's jobs: request deadlines finish every stuck request, lost member asks are re-sent, and every step is a conditional update or a keyed send

- Status: Accepted; the cron's decline notice is a push, not a text, amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md)
- Date: 2026-12-03
- Deciders: Server engineer (S11.2), orchestrator
- Related: [architecture §6.2](../architecture.md#62-one-hourly-cron-idempotent-jobs), [architecture §5.4](../architecture.md#54-join-requests), [0037](0037-no-enumeration.md), [0044](0044-clock-is-only-source-of-now.md), [0054](0054-single-hourly-cron-tick.md), [0055](0055-idempotent-sends-via-notice.md), [0075](0075-notify-channels-retries-and-partial-delivery.md) (amends who retries the member ask), [0087](0087-join-request-name-rules-and-deferred-asks.md), [0094](0094-vouch-answers-once-while-confirming.md) (amends the hand-over backstop), [0095](0095-request-card-built-in-two-idempotent-steps.md), [0097](0097-owner-request-decisions.md)

## Context

[0054](0054-single-hourly-cron-tick.md) fixes one hourly tick running every
job that is "due and not yet done", and [0055](0055-idempotent-sends-via-notice.md)
makes each send idempotent. Three reviews left the tick work beyond that:
requests stay `CONFIRMING` when no name matched a member, when the answer's
`after()` hand-over was lost before its status update, or when a matched
member was removed before answering ([0094](0094-vouch-answers-once-while-confirming.md));
`WITH_OWNER` requests can lack their card ([0095](0095-request-card-built-in-two-idempotent-steps.md));
a `FILTERED` request must be declined without looking like Yoyo's decision
([0097](0097-owner-request-decisions.md)); and a member ask sent with
`after()` ([0087](0087-join-request-name-rules-and-deferred-asks.md)) is lost
if its instance dies, which [0075](0075-notify-channels-retries-and-partial-delivery.md)
says is never resent.

## Decision

- **Registry.** `src/lib/jobs.ts` holds `{name, dueAt(studioNow, settings),
  run(now)}` jobs. `runDueJobs(now)` runs each due job in order and returns
  `{studioDate, studioMinute, jobs: {<name>: {sent, skipped, failed}}}`; a job
  that is not due is absent. A job that throws is reported `{failed: 1}` and
  never stops the next. Evening jobs use `fromHour(h)` ("minute ≥ h·60").
  This story registers `requestDeadlines`, `vouchAsks` and `rateLimitCleanup`,
  all due on any tick.
- **`requestDeadlines`** (`joinRequests.runRequestDeadlines`), in this order:
  1. re-send the cron's decline text while it is owed (no `Notice` row, or
     `failed` with attempts left), for cron declines (`decidedAt` null) whose
     deadline passed in the last 7 days and whose requester is still `PENDING`;
  2. hand over any `CONFIRMING` request whose matched members have all
     answered, before its deadline (`maybeHandToOwner`, which re-checks and
     moves conditionally): a lost `after()` hand-over costs at most an hour;
  3. move every `CONFIRMING` request past `deadlineAt` to `WITH_OWNER`
     (`updateMany … WHERE status = 'CONFIRMING' AND deadlineAt <= now`),
     whatever was or was not answered;
  4. decline every `FILTERED` request past `deadlineAt`
     (`updateMany … WHERE status = 'FILTERED'` → `DECLINED`, **`decidedAt`
     left null**) and text the neutral decline under `request-declined:<id>`,
     only to a requester still `PENDING`;
  5. run `buildMissingCards(now)`, which builds and sends every card still
     owed, those moved in 2 and 3 included. Cards are built in this one place.
- **`vouchAsks`** (`joinRequests.resendMemberAsks`): every unanswered
  confirmation with a member who is still `ACTIVE`, on a request that is
  `CONFIRMING` and before its deadline, whose `vouch-ask:<confirmationId>` is
  still owed, is sent under that same key. The inline `after()` send is
  unchanged; whichever claims the key first sends, the other is skipped. The
  batch limit (100) counts owed asks: the job pages past asks already sent, so
  old settled asks can never starve a newer owed one.
- **`rateLimitCleanup`** deletes `RateLimit` windows that started more than
  24 hours ago, the longest window any limit uses; `hit()` refuses a longer
  window, so the cleanup can never reset a live count.
- **Counting.** `sent` and `failed` are notices this run sent or failed to
  send. A card counts as `sent` only when this run's owner notice went out
  (`buildRequestCard` → `built`); when its `notify` answers `skipped`
  (another run's claim on `request-card:<id>` won, or Yoyo has no channel),
  the card is finished (`ownerNotifiedAt` set) but `buildRequestCard` returns
  `notify_skipped` and the tick counts it `skipped`. `skipped` is anything
  another run already did or nobody can receive: a key not owed, a conditional
  move that found no row, a builder that lost the race, a notice already
  claimed, a decline with no one to text. A second tick reports what the first
  did as `skipped` or not at all; it never sends again, and two ticks at once
  report each send exactly once between them.
- **The route.** `GET /api/cron/tick` takes `now` from `clock.now()` only
  ([0044](0044-clock-is-only-source-of-now.md)) and requires `Authorization:
  Bearer $CRON_SECRET`, compared with `timingSafeEqual` over SHA-256 digests.
  An unset or blank `CRON_SECRET` refuses every caller. `vercel.json` declares
  the hourly schedule `0 * * * *` exactly as 0054 decided.

## Consequences

- Positive: no request can sit `CONFIRMING` past its deadline, or
  `WITH_OWNER` without a card, for more than a tick; a lost member ask goes
  out within the hour; the FILTERED decline is indistinguishable to the
  requester from a real one and invisible to Yoyo, with no schema change.
- Positive: two ticks at once send each notice once (Postgres test).
- Negative: a member removed after being asked is never re-asked, and at the
  deadline the card shows her as "no answer". A requester whose cron decline
  text failed three times, or more than 7 days ago, is not texted again.
- Negative: each step takes at most 50 requests (100 owed asks, 20 cards) per tick;
  a larger backlog drains over several ticks.
- Follow-ups: S11.3/S11.4 register the reminder, unpaid and briefing jobs with
  `fromHour(17/18/19)`. On Vercel Hobby (not the plan) the schedule would be
  changed by hand to `0 1 * * *`; Hobby rejects an hourly cron at deploy time.

## Alternatives considered

- **Build the card inside the deadline move** (as `maybeHandToOwner` does):
  two code paths building cards, and a build that throws mid-loop would stop
  the rest; the sweep already handles one failure at a time.
- **Leave a fully answered request for its deadline** (0094 as written):
  Yoyo could wait up to the full timeout for a card that was ready.
- **Call `notify` for every candidate and let the claim skip**: one failed
  insert per sent key per tick, and a long list of sent asks or declines would
  crowd out the ones still owed.
- **Set `decidedAt` on the FILTERED decline and filter on `phraseOk`**:
  rejected by 0097 (a blocked identity or a rate-limited IP has the right phrase).
- **A tick-level lock row**: a crashed tick would hold it; per-row conditional
  updates and keyed sends already make overlap safe.
