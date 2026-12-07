# 0102. The evening briefing: code-computed facts narrated, notes appended verbatim, rebuilt when read so it never goes stale, and its own words as a text

- Status: Accepted; the request card's text, which this kept in 0075's push words, amended by [0108](0108-request-card-text-in-its-own-words.md); no text fallback for the briefing, amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md); the narration is the template and `source` is always `template`, amended by [0111](0111-deterministic-only-no-ai.md)
- Date: 2026-12-03
- Deciders: Server engineer (S11.4), orchestrator
- Related: [PRD §4.5](../PRD.md#45-private-notes), [architecture §6.2](../architecture.md#62-one-hourly-cron-idempotent-jobs), [architecture §7](../architecture.md#7-ai-claude), [architecture §9](../architecture.md#9-notifications), [ux-design §6.2](../ux-design.md#62-push), [0004](0004-ai-informs-never-decides.md), [0010](0010-private-notes-never-sent-to-model.md), [0052](0052-claude-with-cost-ceiling-and-rates-table.md), [0053](0053-facts-in-code-model-narrates.md), [0054](0054-single-hourly-cron-tick.md), [0055](0055-idempotent-sends-via-notice.md), [0075](0075-notify-channels-retries-and-partial-delivery.md) (amends its owner text fallback for the briefing), [0100](0100-reminder-and-unpaid-nudge-jobs.md)

## Context

[0010](0010-private-notes-never-sent-to-model.md) and
[0053](0053-facts-in-code-model-narrates.md) say the briefing is assembled in
code: the model narrates computed schedule facts and Yoyo's notes are appended
verbatim. They did not say which facts, what the briefing says when the day
changes after it was written (a cancellation at 20:00, a note added at 21:00),
or how Yoyo hears about it without the app.
[0075](0075-notify-channels-retries-and-partial-delivery.md) made the owner's
text fallback the push's words behind the studio name, which for the briefing
reads "Tomorrow. Kara at 10:00am — Gel manicure. 1 note." and leaves the note
count with nowhere to go.

## Decision

- **Facts** (`briefingFacts(date, now)` in `src/lib/briefing.ts`): the day's
  `BOOKED` or `COMPLETED` visits of non-demo clients, each as first name (the
  stored name through `personName`, else "A client"), start, service and
  length; whether the day is closed (not its note); the count of join requests
  `WITH_OWNER`; the count of visits up to now that owe payment (`owesPayment`,
  the rule Today uses). The queries select no phone, email, address or note
  column. `factLines(facts)` turns them into one sentence each; that list is the
  model's whole input (`ai.writeBriefing`), and the template is the same lines
  joined, so ceiling, error and off-schema all fall back to the same facts.
- **Notes**: `composeBriefing(narration, notes)` appends "Your notes on
  {first name}:" and each of her notes on that client, oldest first, exactly as
  written, after the narration. Code only; the notes never enter a model call.
- **Stored and rebuilt when read, from today on**: `Briefing` gains `facts`
  (the fact lines), `narration`, `source` (`ai` | `template`) and
  `generatedAt`, all additive. For today or later, `buildBriefing(date, now)`
  recomputes the facts and notes every time: the same fact lines as the stored
  row reuse its narration with no model call; changed lines are narrated
  again; the notes are always appended as they are now. The row is written
  only when the body changes, and `generatedAt` says when. Two builds at once
  may both narrate; the upsert keeps one and both are true.
- **The past is frozen**: the request and unpaid counts are "as of now", so a
  past date re-narrated today would be rewritten with today's counts. For a
  date before today (studio time) the stored narration, `source` and
  `generatedAt` are returned as they are, with her notes appended as they are
  now. With no stored row, the template over the day itself (visits, closed;
  without the counts) is returned. A past date never calls the model and never
  writes a row.
- **The future is bounded by the booking window**: the API refuses a date more
  than `Settings.bookingWindowDays` (default 28) after today with
  `400 invalid_date`. Nothing can be booked beyond the window, and the bound
  stops arbitrary dates from creating rows.
- **Job** `eveningBriefing` (`src/lib/jobs/eveningBriefing.ts`), due with
  `fromHour(19)`: one send per studio day under `briefing:<tomorrow>`. A settled
  key is `skipped` before anything is built, so later ticks make no model call.
  Otherwise it builds tomorrow's briefing and calls
  `notifyOwner('owner_briefing')` with the first visit and the note count: the
  ux-design §6.2 push to `/owner/briefing/<date>`. It is sent on an empty day
  too ("No one booked tomorrow."). The push and text never carry the notes, the
  narration or the address.
- **Text when Yoyo has no device, in its own words** (amends
  [0075](0075-notify-channels-retries-and-partial-delivery.md) for the
  briefing, as [0100](0100-reminder-and-unpaid-nudge-jobs.md) did for the
  unpaid nudge): "{Studio}: tomorrow, Kara at 10:00am — Gel manicure. Your
  briefing and 1 note are in the app." / "… Your briefing is in the app." /
  "{Studio}: no one booked tomorrow." The request card keeps 0075's push words.
- **API**: `GET /api/v1/owner/briefing?date` (owner-only, `requireOwner`;
  default tomorrow in studio time) → `{date, body, generatedAt, source,
  narration, notes: [{clientName, notes: string[]}]}`, built through
  `buildBriefing`, so it exists on demand. `narration` is the only model or
  template text: the app labels it as a summary when `source` is `ai`
  ([0004](0004-ai-informs-never-decides.md)), and shows `notes` as Yoyo's own,
  never labelled AI. Clients must not split `body` on the "Your notes on"
  heading. `body` (narration then notes) stays for compatibility.

## Consequences

- Positive: the briefing never says a client is coming after she cancelled,
  and a note added after 19:00 is in it, at no model cost unless the facts
  changed. Nothing Yoyo wrote about a client reaches a third party.
- Positive: every fallback (ceiling, error, bad output, a phone-like fact)
  still shows the same facts with the notes.
- Negative: opening the briefing does a few reads each time, and a changed day
  (today or later) costs one more model call. The push sent at 19:00 says what
  was true then; the screen says what is true now until the day has passed,
  then what was last written.
- Negative: a past day that was never briefed shows only the template, with
  no request or unpaid counts.
- Negative: the response carries the narration and notes twice (`body` and
  the structured fields) until no reader needs `body`.
- Follow-ups: the iOS Today preview and `/owner/briefing/<date>` screen
  (S11.5) read this route.

## Alternatives considered

- **Freeze the row at 19:00 (build only when missing):** simplest, but a
  cancellation or a late note leaves the briefing wrong until the next day,
  and facts must be accurate ([0053](0053-facts-in-code-model-narrates.md)).
- **Rebuild and narrate on every read:** a model call each time Yoyo opens
  Today.
- **Rebuild past dates too:** today's request and unpaid counts would
  overwrite what that evening's briefing said.
- **Only `body`, and let the app split it on the heading:** fragile, and a
  note that contains the heading would be mislabelled as AI text.
- **Any future date, or a fixed 14 days:** the booking window is the furthest
  anything can be booked, and it follows Yoyo's own setting.
- **Keep 0075's push words as the text:** "1 note." in a text says nothing
  about where the note is.
- **Send the notes or the narration in the push or text:** notes are private
  and lock screens and SMS are not; the push says only how many.
- **Skip the push when no one is booked:** ux-design §6.2 has words for it,
  and an evening with no message reads like a failure.
