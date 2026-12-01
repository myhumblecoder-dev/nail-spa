# 0065. Owner tabs: Today, Calendar, People, Messages, Settings

- Status: Accepted
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [ux-design §3.4](../ux-design.md#34-owner-mode--ios-tabview-5-tabs), [ux-design §8](../ux-design.md#8-decisions-made-here-engineersowner-should-know), [0014](0014-one-ios-app-two-modes.md)

## Context

The owner has seven areas (today, calendar, clients, requests, messages,
settings, payments) and iOS fits five tabs comfortably.

## Decision

- **Today** (landing; today's client, "Needs you", tomorrow's briefing) ·
  **Calendar** (month + agenda, days off) · **People** (segmented Clients |
  Requests; badge = pending cards; "+" invites a level-1 friend) · **Messages**
  (threads, unread first) · **Settings**.
- Payments live on Today ("Needs you": unpaid) and in Settings › Payments log.
- Badges on People and Messages only.

## Consequences

- Positive: every daily task is one tap from launch.
- Negative: Requests sit one segment deep inside People; the People badge
  shows pending cards so they are not missed.

## Alternatives considered

- **Requests and Clients as separate tabs, no Calendar tab:** the earlier
  architecture draft; hides the calendar, which Yoyo uses daily.
