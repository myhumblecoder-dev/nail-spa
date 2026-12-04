# 0013. Native SwiftUI iOS app plus a Next.js website for Android and web

- Status: Accepted; website and Android parts superseded by [0091](0091-website-is-a-landing-page-ios-only-client.md); iPhone only, no Android client at all, amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md)
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [PRD §11](../PRD.md#11-platforms), [architecture §1](../architecture.md#1-system-overview), [0014](0014-one-ios-app-two-modes.md), [0015](0015-nextjs-api-routes-on-vercel-pro.md), [0024](0024-universal-links-with-web-fallback.md)

## Context

Yoyo and most clients have iPhones; some friends have Android phones. Invites
arrive as a text link, and asking a friend to install an app before they can
even accept is friction that loses people. BotGuild already runs Roughly
(`../nutrition-coach`) on SwiftUI + Next.js on Vercel, with tested patterns for
auth, push, CI, TestFlight and App Review.

## Decision

- **iOS:** a native SwiftUI app (owner mode and client mode in one app).
- **Everyone else:** a mobile-first Next.js website that can do everything a
  client needs (invite accept, request, booking, messages, account).
- Both use the same JSON API in the same Next.js project.

## Consequences

- Positive: reuse of Roughly's proven stack and lessons; Android friends are
  served; an invite link works in any browser, so there is no install wall.
- Negative: client screens are built twice (SwiftUI and React).
- Follow-ups: keep web and iOS client screens matching in name, order and copy
  ([ux-design §1](../ux-design.md#1-principles)).

## Alternatives considered

- **Expo / React Native (one codebase for iOS and Android):** a new stack for
  the team with none of Roughly's proven code; still needs a website for invite
  links; Android native is a non-goal anyway.
- **iOS only:** shuts out Android friends and forces an install before an
  invite can be accepted.
- **Web only (PWA):** weaker push and sign-in on iOS; Yoyo's owner tools want a
  native app.
