# 0068. The studio address is never shown in-app; only in the day-before text

- Status: Reminder push wording amended by [0100](0100-reminder-and-unpaid-nudge-jobs.md); superseded by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md)
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [PRD §3](../PRD.md#3-goals-and-non-goals), [PRD §10](../PRD.md#10-privacy-and-safety), [ux-design §6.1](../ux-design.md#61-sms-twilio--keep-under-160-chars-where-possible-always-start-with-the-studio-name-so-its-recognisable), [ux-design §8](../ux-design.md#8-decisions-made-here-engineersowner-should-know), [architecture §3](../architecture.md#3-authorization), [0036](0036-owner-only-data-location-shape-scope.md)

## Context

The studio is Yoyo's home. The address should reach only clients with a
confirmed booking, as late as practical, and leave as few copies as possible.

## Decision

- The address and arrival notes appear **only** in the day-before reminder text
  of a `BOOKED` booking (and to the owner).
- Never in confirmations, pushes, emails, calendar (.ics / EventKit) files, or
  any web or app screen. The client reminder push says "The address is in your texts."
- No client DTO carries the address.
- If a booking is made after its reminder would have gone out, the reminder is
  sent on the next opportunity (immediately or the next tick).

## Consequences

- Positive: minimal exposure; one place to audit.
- Negative: a client who loses the text must message Yoyo.
- Follow-ups: a leak-guard test asserts no client DTO has `address` or
  `addressNote`. UX open question 4 may revisit it with a superseding ADR.

## Alternatives considered

- **Show in-app from the day before (architecture §3):** more copies and screenshots.
- **Address in the confirmation:** weeks of exposure for a booking that may be cancelled.
