# 0051. Every push carries a `route`; one Router handles pushes and links

- Status: Accepted; no texts, so no text links, amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md)
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [architecture §9](../architecture.md#9-notifications), [ux-design §4.10](../ux-design.md#410-notification-tap-routing), [0024](0024-universal-links-with-web-fallback.md), [0050](0050-apns-direct.md)

## Context

Roughly has no tap routing (no `UNUserNotificationCenterDelegate`), so every tap
just opens the app. Yoyo's alerts are only useful if a tap lands on the card,
day or thread.

## Decision

- Every push payload includes a top-level `route` (an app path such as
  `/owner/requests/<id>`, `/bookings/<id>`, `/messages`), plus optional
  `thread-id` and collapse id.
- The iOS app sets a notification delegate at launch and passes `route` to the
  same `Router` that handles universal links. Unknown or stale routes open the
  tab root (with a one-line banner where the target no longer exists).
- Texts that need a tap link to the website path of the same shape.

## Consequences

- Positive: taps go where they should; one routing table to test.
- Negative: route strings are an API contract with shipped builds.

## Alternatives considered

- **No routing (Roughly):** every tap is a hunt.
- **Full URLs in payloads:** couples pushes to the domain.
