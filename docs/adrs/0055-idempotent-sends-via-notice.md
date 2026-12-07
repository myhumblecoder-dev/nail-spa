# 0055. Every send is idempotent through the `Notice` ledger

- Status: Accepted; reminder key amended by [0071](0071-reminder-key-includes-visit-date.md); retry scope amended by [0075](0075-notify-channels-retries-and-partial-delivery.md); every send is a push plus an in-app record, no texts, amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md); a row `claimed` past a timeout is taken back and resent by the tick, amended by [0117](0117-notice-stores-its-payload-and-the-tick-retries-failed-and-stuck-sends.md)
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [architecture §6.2](../architecture.md#62-one-hourly-cron-idempotent-jobs), [0054](0054-single-hourly-cron-tick.md)

## Context

Overlapping cron runs, retries and double taps could text a client twice.
A crashed run should leave evidence, not silence.

## Decision

- Every send (scheduled or inline: confirmations, invites, vouch asks) has a key
  naming the event, not the attempt (`reminder:<bookingId>`, `briefing:<date>`).
- Before sending, insert `Notice{key, status: "claimed"}`; a unique violation
  means another run owns it, so skip. After sending: `sent`, or `failed` with
  `lastError`; the tick retries `failed` up to 3 attempts.

## Consequences

- Positive: no double texts; a second tick reports everything `skipped`.
- Negative: a send that succeeded but crashed before marking `sent` stays
  `claimed` and is not retried (accepted: a missing text beats a duplicate).

## Alternatives considered

- **Flags on the business rows (`reminderSentAt`):** racy and scattered.
