# 0075. `notify()` owns channels; a retry re-claims a failed key and sends only the channels still owed

- Status: Accepted; member-ask retries amended by [0098](0098-cron-tick-jobs-and-request-deadlines.md); owner text fallback amended by [0100](0100-reminder-and-unpaid-nudge-jobs.md), [0102](0102-evening-briefing-facts-notes-and-rebuild.md) and [0108](0108-request-card-text-in-its-own-words.md); a STOP on the text settles it, amended by [0104](0104-twilio-rest-providers-build-check-and-stop-settles.md); channels are push plus an in-app record, no text, amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md); a Notice stores its rendered payload and the tick resends failed rows, inline sends included, amended by [0117](0117-notice-stores-its-payload-and-the-tick-retries-failed-and-stuck-sends.md)
- Date: 2026-11-30
- Deciders: server-engineer (S2.5), orchestrator (accepted with the copy decisions)
- Related: [0055](0055-idempotent-sends-via-notice.md) (amends its retry scope), [0049](0049-twilio-verify-and-messaging-a2p-10dlc.md), [0051](0051-push-payloads-carry-route.md), [0068](0068-address-never-shown-in-app.md), [architecture §9](../architecture.md#9-notifications), [ux-design §6](../ux-design.md#6-copy)

## Context

[0055](0055-idempotent-sends-via-notice.md) says a send claims a `Notice` key
and that "the tick retries `failed` rows up to 3 attempts", but a `Notice` row
stores only the key, not the message, so it cannot be re-sent from the row
alone. A notice can also go to two channels (text and push), and one of them
can fail while the other gets through. And ux-design §6 leaves a few words
unwritten or in tension with [0049](0049-twilio-verify-and-messaging-a2p-10dlc.md).

## Decision

- **One function sends.** `src/lib/notify.ts` holds the channel table per
  event (in its header) and is the only caller of the text and push
  providers outside `src/lib/providers/`. Words come only from
  `src/lib/copy.ts`; push routes only from `appRoute` in `src/lib/links.ts`,
  and `notify` refuses a route outside that table.
- **A retry is the same `notify` call again.** `claim(key)` inserts; on a
  unique violation it takes the row back only if it is `failed` with
  `attempts < 3`, in one conditional update (so two racing retries cannot both
  win). A `claimed` row is never taken back (it may have been sent before a
  crash).
- **A notice is `sent` only when every channel it owes got through.** If one
  channel delivered and the other did not, the row is marked `failed` and its
  `channel` is narrowed to the channels that did *not* get through. A re-claim
  keeps that stored channel and sends only it, so a retry never repeats the
  channel that worked and never loses the one that failed (the reminder push
  says "the address is in your texts": the text must still arrive). An owed
  channel that is no longer possible (opted out, no device) fails again
  instead of being swapped for another. No schema change: `channel` already
  holds `sms`, `push` or `sms+push`.
- **Who retries.** Scheduled jobs (reminder, briefing, unpaid nudge, request
  deadlines) retry by re-running their due job on the next tick, which calls
  `notify` with the same key. Inline sends (`booking_confirmed`, `invite`,
  `member_confirmation_ask`, `request_approved`, `request_declined`) are
  attempted once, in the request; a failure stays visible in the ledger
  (`failed`, `lastError`) and is not resent automatically.
- **`retryable()` is a monitoring list**, not a resend queue: the `failed` rows
  with attempts left, for the S11 health check. A row holds no message, so
  nothing can be resent from it.
- **No channel, no claim.** A notice with nothing to send (opted out and no
  device; owner alert about the demo account; unknown user or a phone that
  does not normalise) returns `skipped` without claiming the key. The App
  Review demo account is never texted (its number is fictional and must
  never reach Twilio); pushes to its devices are fine.
- **Copy decisions made here:** the invite text starts with the studio name
  (0049 wins over the ux-design §6.1 draft, which led with the inviter); the
  "cancelled by Yoyo" push, which §4.10 routes but §6.2 has no words for, reads
  "Visit cancelled / {Owner} has had to cancel your visit on {date}. Tap to pick
  another day."; the owner's text fallback (request card and briefing, when she
  has no device) is the push's title and body behind the studio name. "Message
  from Yoyo" stays push-only for now, as §6.1 has no text for it (S10.1 adds a
  text fallback for clients without the app).

## Consequences

- Positive: retries need no stored payload; a retry sends only what is owed,
  so a failed text is retried without a second push (and the reverse);
  nothing in business code chooses channels or writes copy.
- Negative: an inline send that fails is not resent by itself; it shows in
  the ledger and the S11 health check. A notice row's `channel` after a
  partial delivery names what is owed, not everything that was attempted
  (`lastError` keeps the reason). A web-only client gets no signal for a
  message from Yoyo until S10.1.
- Follow-ups: S11 (cron) retries scheduled jobs by re-running them and reports
  `retryable()` in its health check. The copy decisions above were accepted
  with this ADR.

## Alternatives considered

- **Store the rendered message on `Notice` and resend from the row:** a schema
  change, and the address would be stored in the reminder's row.
- **Separate keys per channel (`<key>:sms`, `<key>:push`):** each channel
  retried on its own, but every caller and every test would juggle two keys,
  and the ledger stops reading as one row per event.
