# 0023. App Review demo account whose bookings never hold a day

- Status: Accepted; the demo account (Apple sign-in through a reusable demo invite, a placeholder address) amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md)
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [architecture §10.6](../architecture.md#106-distribution-and-app-review), [0045](0045-one-client-per-day-unique-dayhold.md)

## Context

App Review must reach every feature, but the app is invite-only and a reviewer's
test booking would take a real day from a real client.

## Decision

- A dedicated Google account, pre-admitted, phone verified, terms accepted,
  with `User.isDemo = true`.
- Demo bookings keep `dayHold = null`, are hidden from Yoyo's calendar and send
  no owner alerts.
- Owner mode is explained in the review notes with a screen recording; only the
  fenced block of `ios/REVIEW-NOTES.md` is sent to Apple (Roughly rule).

## Consequences

- Positive: reviewers can book freely without harm.
- Negative: an `isDemo` branch in booking and notification code to test.

## Alternatives considered

- **Reviewer books real days:** blocks real clients.
- **Separate review server:** another environment to keep in sync.
