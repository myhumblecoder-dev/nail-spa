# 0005. Booking rules: one client a day, 9–14, ends by close, 28 days, one upcoming

- Status: Accepted
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [PRD §5](../PRD.md#5-booking-rules), [architecture §5.2](../architecture.md#52-booking), [0006](0006-no-show-pause.md), [0007](0007-today-is-not-bookable.md), [0045](0045-one-client-per-day-unique-dayhold.md)

## Context

Yoyo takes one client a day, mornings only, in her home. Rules have to be
simple enough to explain in one sentence and enforced by the server, not just
hidden in the UI.

## Decision

| Rule | Default | Owner can change |
|---|---|---|
| Clients per day | 1 | No |
| Working window | 9:00–14:00 (`dayStartMinute` 540, `dayEndMinute` 840) | Yes |
| Start times | every 30 min (`slotStepMinutes`), and the **service must end by close** | Step: yes |
| Booking window | 28 days ahead (`bookingWindowDays`) | Yes |
| Upcoming bookings per client | 1 (`maxUpcoming`) | Yes |

A start is valid when `start ≥ dayStart`, `(start − dayStart) % step = 0` and
`start + duration ≤ dayEnd` (so a 90-minute service's last start in a 9–14 day
is 12:30). The rules are pure functions (`startTimes`, `canBook`) checked again
on the server for every booking and change, inside a transaction that locks the
client's `User` row so a double tap cannot create two upcoming bookings.

## Consequences

- Positive: one-sentence rules; the server is the only authority.
- Negative: no overlap or multi-client days, ever, without a new ADR.
- Follow-ups: v1 has no cancellation cut-off setting (clients change or
  cancel up to the day before; [0007](0007-today-is-not-bookable.md)); a cut-off
  is a possible later setting once Yoyo's terms say so. "One or two upcoming for
  regulars" is PRD open question 3.

## Alternatives considered

- **Start must be before close:** leaves Yoyo working past 14:00.
- **Free-form times:** harder to show, no benefit for one client a day.
- **UI-only enforcement:** a second client (web vs iOS) or a race breaks it.
