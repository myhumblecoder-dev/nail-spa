# 0075. `notify()` owns channels; a retry re-claims a failed key; one delivered channel counts as sent

- Status: Accepted
- Date: 2026-11-30
- Deciders: server-engineer (S2.5), orchestrator (accepted with the copy decisions)
- Related: [0055](0055-idempotent-sends-via-notice.md) (elaborates), [0049](0049-twilio-verify-and-messaging-a2p-10dlc.md), [0051](0051-push-payloads-carry-route.md), [0068](0068-address-never-shown-in-app.md), [architecture §9](../architecture.md#9-notifications), [ux-design §6](../ux-design.md#6-copy)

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
  crash). The tick retries by re-running its due job, which calls `notify`
  with the same key; `retryable()` lists what is pending.
- **One delivered channel makes the notice `sent`.** If the push got through
  and the text failed (or the reverse), the row is `sent` with the other
  channel's error in `lastError`; it is not retried, because retrying would
  repeat the channel that worked. Only when no channel delivered is it `failed`.
- **No channel, no claim.** A notice with nothing to send (opted out and no
  device; owner alert about the demo account; unknown user) returns `skipped`
  without claiming the key.
- **Copy decisions made here:** the invite text starts with the studio name
  (0049 wins over the ux-design §6.1 draft, which led with the inviter); the
  "cancelled by Yoyo" push, which §4.10 routes but §6.2 has no words for, reads
  "Visit cancelled / {Owner} has had to cancel your visit on {date}. Tap to pick
  another day."; the owner's text fallback (request card and briefing, when she
  has no device) is the push's title and body behind the studio name. "Message
  from Yoyo" stays push-only, as §6.1 has no text for it.

## Consequences

- Positive: retries need no stored payload; a failed text can never cause a
  second push; nothing in business code chooses channels or writes copy.
- Negative: a notice whose text failed but whose push worked never gets the
  text (accepted, as in 0055: missing beats duplicate). A web-only client gets
  no signal for a message from Yoyo until a text for it is agreed.
- Follow-ups: S11.x (cron) retries by re-running due jobs. The copy decisions
  above were accepted with this ADR.

## Alternatives considered

- **Store the rendered message on `Notice` and resend from the row:** a schema
  change, and the address would be stored in the reminder's row.
- **Separate keys per channel (`<key>:sms`, `<key>:push`):** each channel
  retried on its own, but every caller and every test would juggle two keys,
  and the ledger stops reading as one row per event.
