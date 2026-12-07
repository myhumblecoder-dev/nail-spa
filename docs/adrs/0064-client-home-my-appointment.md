# 0064. The client home is "My appointment"; booking is a flow, not a tab

- Status: Accepted
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [ux-design §3.3](../ux-design.md#33-client-mode--ios-tabview), [ux-design §8](../ux-design.md#8-decisions-made-here-engineersowner-should-know), [0005](0005-booking-rules-one-client-per-day.md), [0066](0066-invite-hidden-for-level-2.md)

## Context

A client has at most one upcoming booking. A separate Book tab would mostly
show "already booked".

## Decision

- Client tabs (iOS): **Visit** (root: My appointment), Messages, Invite
  (level-1 only), Account. The web bottom bar uses the same items.
- My appointment shows the upcoming visit card (Change / Cancel), or an empty
  state with **Book a visit**; the booking flow opens from there (iOS sheet,
  web `/book`). Past visits and the Venmo card live here too.
- Member-confirmation asks appear as a card at the top of Visit.

## Consequences

- Positive: the most common question ("when is my visit?") is the first screen.
- Negative: booking is one tap deeper (Visit → Book a visit).

## Alternatives considered

- **Book tab + My booking tab:** duplicate, mostly-empty screens.
