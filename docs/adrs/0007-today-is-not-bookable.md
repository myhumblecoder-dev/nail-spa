# 0007. Today is not bookable

- Status: Accepted
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [0005](0005-booking-rules-one-client-per-day.md), [architecture §5.2](../architecture.md#52-booking), [ux-design §4.4](../ux-design.md#44-booking), `src/lib/booking.ts` (`inWindow`, `canClientChange`)

## Context

Yoyo plans her day the evening before (briefing at ~19:00, address reminder at
~17:00). A same-day booking would arrive after both and catch her unprepared.
An evening-before cut-off (e.g. book by 20:00) was suggested in the UX draft.

## Decision

The booking window starts **tomorrow** (studio-local): `date > today`. Clients
also cannot change or cancel a same-day visit in the app; they message Yoyo.
The calendar runs from tomorrow to the end of the booking window (today, if it
appears in the grid, is dimmed and labelled, never selectable).
**There is no minimum-notice setting and no evening cut-off in v1**: anything
from tomorrow onward is bookable, at any hour. `Settings.minNoticeHours` and
`Settings.cancelNoticeHours` are removed from the schema (neither was read by
any code).

## Consequences

- Positive: safe default with no new setting; the reminder and briefing always
  precede the visit.
- Negative: a genuinely free same-day slot cannot be filled through the app.
- Negative: a booking for tomorrow can arrive late the evening before, after
  the briefing; the reminder is then sent right after the confirmation.
- Follow-ups: an evening cut-off or a cancellation cut-off is a possible later
  setting if Yoyo asks; it needs a superseding ADR and an additive schema field.

## Alternatives considered

- **12 hours' notice (`minNoticeHours`):** allows a 7am booking for 9am, after
  the briefing.
- **Book until 20:00 the evening before:** the UX draft's suggestion; deferred
  as a possible later setting, not v1.
