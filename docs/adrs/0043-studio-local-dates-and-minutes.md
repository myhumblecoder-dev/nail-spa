# 0043. Studio-local date strings and minutes after midnight

- Status: Accepted
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [architecture §6.1](../architecture.md#61-studio-time), [0044](0044-clock-is-only-source-of-now.md), [0045](0045-one-client-per-day-unique-dayhold.md)

## Context

The studio has exactly one day, its own. Storing timestamps would let a server
in UTC, a browser abroad or a DST change shift a booking to another day or
create and eat slots. Roughly's "every user's day is their own" bugs came from this.

## Decision

- Every calendar fact is studio-local: dates are `"YYYY-MM-DD"` strings, times
  are minutes after local midnight (`startMinute`), and `Settings.timezone` is
  an IANA zone.
- `src/lib/studioTime.ts` is the **only** place that converts between instants
  and studio dates/minutes (`Intl.DateTimeFormat`; no date library), tested
  across both DST transitions.
- Clients display what the server sends and do no zone math; iOS formats with a
  `Calendar` pinned to the studio zone from `/studio`, never `.current`.

## Consequences

- Positive: DST and host time zones cannot move a booking; date strings sort and
  compare as strings.
- Negative: anything needing an instant (reminder timing) must convert explicitly.

## Alternatives considered

- **UTC timestamps:** the source of the bugs above.
- **A date library (Luxon, date-fns-tz):** unnecessary given `Intl`.
