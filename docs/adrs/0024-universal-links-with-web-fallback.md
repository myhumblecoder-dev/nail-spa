# 0024. Universal links with a working web fallback; no install wall

- Status: Accepted; the web fallback is superseded by [0091](0091-website-is-a-landing-page-ios-only-client.md) (a landing page, not a complete web flow); `/m/*` dropped and the AASA lists `/i/*` only, amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md)
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [architecture §10.4](../architecture.md#104-links), [architecture §14.6](../architecture.md#146-links-in-the-simulator), [0013](0013-native-swiftui-app-plus-nextjs-website.md), [0051](0051-push-payloads-carry-route.md)

## Context

Invite and member-confirmation links arrive by text. Some recipients have the
app, some do not, some use Android.

## Decision

- `https://<domain>/i/*` (invite) and `/m/*` (confirmation) are universal links
  via `/.well-known/apple-app-site-association`; if the app is not installed, the
  same URL is a complete web page.
- One iOS `Router` handles universal links and push routes; an invite code opened
  signed-out is held through sign-in, phone and terms, then redeemed.
- Debug builds also accept `nailspa://` with the same paths for the Simulator.

## Consequences

- Positive: every link works everywhere; no "install the app" step.
- Negative: universal links can only be tested on a real domain (TestFlight).

## Alternatives considered

- **Custom scheme only:** breaks for people without the app.
- **Smart banner / install wall:** friction the PRD wants to avoid.
