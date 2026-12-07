# 0108. The request card's text to Yoyo has its own words; no owner text reuses a push's words

- Status: Superseded by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md)
- Date: 2026-12-04
- Deciders: Server engineer (issue #124), orchestrator
- Related: [architecture §9](../architecture.md#9-notifications), [ux-design §6.1](../ux-design.md#6-copy), [ux-design §6.2](../ux-design.md#62-push), [0075](0075-notify-channels-retries-and-partial-delivery.md) (amends its owner text fallback for the request card), [0100](0100-reminder-and-unpaid-nudge-jobs.md) (amends its "0075's push words stay for the request card"), [0102](0102-evening-briefing-facts-notes-and-rebuild.md) (amends its "the request card keeps 0075's push words")

## Context

[0075](0075-notify-channels-retries-and-partial-delivery.md) made Yoyo's text,
when she has no device for a push, the push's title and body behind the studio
name. [0100](0100-reminder-and-unpaid-nudge-jobs.md) and
[0102](0102-evening-briefing-facts-notes-and-rebuild.md) gave the unpaid nudge
and the briefing their own words; the request card was the last owner alert
left on push words, so her text read "Yoyo's: New request. Jamie Ortiz — 1 of
2 confirmed. Tap to decide." A text has nothing to tap (issue #124).

## Decision

- **The request card's text has its own words** (`copy.requestCardText`):
  "{Studio}: new request from {Jamie Ortiz} — {1} of {2} confirmed. Decide in
  the app." Same facts as the push (the requester's name and the confirmation
  count), never the request's answers or the AI's notes. ux-design §6.1 lists it.
- **No owner text reuses a push's words.** `ownerPush`'s `smsFallback` takes
  only a text builder; the "reuse the push" option and `ownerFallbackText` are
  gone, so a new owner alert with a text fallback must be given text wording.
- A test builds every event's text from `notify`'s own table and checks none
  says "tap", so a fallback can't slip past the copy tests again.

## Consequences

- Positive: every text Yoyo gets reads as a text and says where to act.
- Negative: one more line of copy to keep in step with ux-design §6.1.
- Follow-ups: none. The push's wording (ux-design §6.2) is unchanged.

## Alternatives considered

- **Strip "Tap to decide." from the push words at send time:** leaves "New
  request." as a stray sentence and keeps the coupling that caused this.
- **Keep the boolean option for future alerts:** it is how the request card
  got push words in a text; a builder costs one line.
