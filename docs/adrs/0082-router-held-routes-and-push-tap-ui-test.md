# 0082. The Router holds routes until stage active, sends other-role routes to the landing tab, and the push tap is UI-tested in a second pass

- Status: Accepted; no phone stage and no Google callback, amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md); the held invite code (`pendingInviteCode`) is superseded by [0109](0109-ios-invite-code-held-by-appstate-redeemed-after-terms.md); link hosts now include APP_DOMAIN as well as the API host, amended by [0118](0118-ios-privacy-manifest-and-app-domain-for-universal-links.md)
- Date: 2026-12-01
- Deciders: Orchestrator, ios-engineer (S4.3)
- Related: [architecture §9](../architecture.md#9-notifications), [architecture §10.4](../architecture.md#104-links), [architecture §14.8](../architecture.md#148-ios-tests), [ux-design §4.10](../ux-design.md#410-notification-tap-routing), [0024](0024-universal-links-with-web-fallback.md), [0051](0051-push-payloads-carry-route.md), [0057](0057-local-first-testing-with-fakes.md), [0058](0058-dev-tools-guarded-dev-only.md), [0076](0076-ui-tests-seed-without-reset.md)

## Context

ADR 0051 and 0024 settle that one `Router` handles links and push taps and
that unknown routes open the landing tab. They leave open what happens to a
route that arrives before the app knows who is signed in (a tap that
cold-launches the app, a link while signed out or onboarding), to a route
for the other role (an owner push tapped after a client signs in on the same
phone), which `https` hosts count as ours, and how a push tap can be tested
automatically when only `simctl` on the Mac can deliver a push and iOS asks
before showing any.

## Decision

- **Held until active.** A route that arrives while the screen is not stage
  `active` (signed out, launching, phone, terms, join, pending) is queued and
  applied in order once it is; the last one is what shows. An `/i/<code>`
  invite stays readable in the queue (`pendingInviteCode`) for the redeem
  step. Leaving `active` (sign-out) resets every tab and stack.
- **Role decides the target.** Owner routes for a client, and client-only
  routes (`/bookings`, `/confirmations`, `/i`) for the owner, open that
  role's landing tab (owner Today, client Visit), exactly like an unknown
  route. `/bookings/<id>` opens Visit's root, which is "My appointment".
  `/m/<id>` is the same destination as `/confirmations/<id>`.
- **Whose URLs.** `https` URLs on the API base URL's host (the website and
  the API share the domain) are ours; any other URL is left for its own
  handler (Google Sign-In's callback in S4.5). The `nailspa` scheme is
  handed to the Router only in Debug, from `NailSpa/Dev/`, matching the
  Debug-only scheme registration (ADR 0058).
- **Gone targets.** A detail screen that gets a 404 for its routed-to target
  calls `Router.detailFetchFailed`, which pops that tab to its root and
  shows the one-line banner from ux-design §4.10. A 404 for something the
  user has already navigated away from is ignored.
- **Strict route values.** An id in a route (request, thread, booking,
  confirmation, invite code) must match `[A-Za-z0-9_-]{1,64}` after
  percent-decoding, and a date must be a real calendar date
  (`YYYY-MM-DD`, so `2026-02-29` and `2026-13-45` fail). Anything else is
  `.unknown` and opens the landing tab. Links and pushes come from outside
  the app and their ids later become parts of API paths, so a `/`, `..`,
  whitespace or control character never gets that far. Detail stories still
  percent-encode ids when they build an API path (architecture §10.4).
- **Push-tap UI test in a second pass.** `scripts/ios-test.sh ui` builds
  once, then runs every UI test but the push tap (including one that
  launches with the Debug-only `-UITestAllowNotifications` and taps Allow).
  Then it sends the push with `scripts/sim-push.sh` to the same simulator by
  UDID, and keeps re-sending it every 4 s while
  `PushRouteUITests/testTappingAPushOpensItsRoute` runs. The test opens the
  app signed in as the owner, waits for a push that arrives while the app is
  open (shown as a banner by `willPresent`), taps that banner, and checks
  the route's screen. If `sim-push.sh` cannot send, the run fails; it does
  not skip. Notification Center is not used: on the iOS 26 cover sheet a
  synthesized tap slides a notification to its "Open" action instead of
  opening the app.
- **UI tests never inherit a session.** A UI test that does not sign in as a
  persona launches with the Debug-only `-UITestResetSession`.

## Consequences

- Positive: a tap or link is never lost to timing, and never shows one
  person's screen to another; the whole route table is unit-tested, and the
  real `simctl push` → banner → tap → screen path runs in every UI run.
- Negative: the UI run is two `xcodebuild` passes, and the push test
  finds the banner by its text in Springboard, which a new iOS may change.
  Not automated: a tap from the lock screen or Notification Center, and a
  cold launch from a tap. Those rely on the delegate being set in
  `didFinishLaunching` and on the pending queue (unit-tested); check them by
  hand with `scripts/sim-push.sh` when that code changes.
- Follow-ups: the real permission prompt (S11) replaces
  `-UITestAllowNotifications` for people; each detail screen story wires its
  fetch to `detailFetchFailed`; the onboarding redeem step consumes
  `pendingInviteCode`.

## Alternatives considered

- **Drop routes that arrive signed out:** loses the cold-launch tap, the
  case that matters most for Yoyo's alerts.
- **Apply an owner route for a client as "unknown" only after an error:**
  the server would refuse the fetch anyway, but the client would first see
  an owner screen's chrome.
- **Fake the tap with a local notification from inside the app:** tests the
  delegate but not the APNs payload shape or `sim-push.sh`.
- **Grant notification permission by editing the Simulator's settings
  files:** undocumented and breaks across Xcode releases.
