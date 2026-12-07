# 0008. Payment in person with a Venmo link; no in-app payments

- Status: Accepted
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [PRD §6](../PRD.md#6-services-and-payment), [ux-design §4.9](../ux-design.md#49-venmo-pay-link), [0046](0046-booking-snapshots-price-and-service.md)

## Context

Yoyo is paid by friends in person, mostly by Venmo or cash. In-app payment would
add a payment processor, PCI scope, refunds, Apple's in-app purchase questions,
and fees, for about fifty clients.

## Decision

- The app never takes money. After the visit, the client sees **Pay Yoyo on
  Venmo**: `venmo://paycharge?txn=pay&recipients={handle}&amount={price}&note=...`,
  falling back to `https://venmo.com/{handle}`. Cash or any other way is fine.
- Yoyo marks bookings paid/unpaid; an end-of-day owner push at 18:00 studio time asks about unpaid visits.
- The amount comes from the booking's price snapshot, not the current menu.

## Consequences

- Positive: no processor, no PCI, no refunds flow, no App Store payment review.
- Negative: "paid" is only as accurate as Yoyo's taps; no deposits.
- Follow-ups: PRD open question on Venmo for every visit (ux Q8).

## Alternatives considered

- **Stripe / Apple Pay in-app:** fees and compliance work for no user need.
- **No payment link at all:** the link saves typing the amount and handle.
