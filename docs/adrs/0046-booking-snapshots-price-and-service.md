# 0046. Bookings snapshot service name, duration and price

- Status: Accepted
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [architecture §5.2](../architecture.md#52-booking), [PRD §6](../PRD.md#6-services-and-payment), [0008](0008-payment-in-person-venmo-link.md)

## Context

Yoyo edits her menu. A price change must not rewrite past visits, the payments
log, a reminder, or the Venmo amount for a booking already made.

## Decision

On booking, copy `serviceName`, `durationMinutes` and `priceCents` from the
`Service` onto the `Booking`. All later reads use the snapshot. `Booking.service`
is `onDelete: Restrict`; services are deactivated, not deleted.

## Consequences

- Positive: history and the Venmo amount are stable.
- Negative: a menu correction does not fix already-made bookings (Yoyo can cancel and rebook).

## Alternatives considered

- **Read live from `Service`:** history changes under Yoyo's feet.
