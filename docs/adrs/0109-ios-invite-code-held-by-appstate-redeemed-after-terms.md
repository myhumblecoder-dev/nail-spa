# 0109. iOS invites: AppState holds the link's code and redeems it at the first stage after terms; the Invite tab creates a link and opens the share sheet

- Status: Accepted
- Date: 2026-12-04
- Deciders: iOS engineer (S6.3), orchestrator
- Supersedes: [0082](0082-router-held-routes-and-push-tap-ui-test.md) in part (the held invite code: AppState holds it, not the Router's queue of held routes, and the Router no longer queues invite routes). The rest of 0082 stands.
- Related: [ux-design §4.1](../ux-design.md#41-invite-accept), [§4.1a](../ux-design.md#41a-invite-a-friend), [ux-design §5](../ux-design.md#5-states), [architecture §2.5](../architecture.md#25-admission-state-machine), [§5.3](../architecture.md#53-invites), [§10.4](../architecture.md#104-links), [§14.8](../architecture.md#148-ios-tests), [0024](0024-universal-links-with-web-fallback.md), [0032](0032-admission-stage-computed-server-side.md), [0037](0037-no-enumeration.md), [0058](0058-dev-tools-guarded-dev-only.md), [0066](0066-invite-hidden-for-level-2.md), [0074](0074-removed-members-refused-by-default.md), [0080](0080-dev-jwks-override-with-committed-test-key.md), [0082](0082-router-held-routes-and-push-tap-ui-test.md), [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md)

## Context

ADR 0024 says an invite code opened signed out is held through sign-in and
onboarding and then redeemed; ADR 0082 kept it readable in the Router's
queue of held routes (`pendingInviteCode`) for that step. Building the step
showed the queue is the wrong home: it is replayed and emptied when the
screen reaches stage `active`, which is exactly when the redeem has just
happened, so the code would be handed over a second time; a link tapped by
someone already past terms is never queued at all; and a refused redeem has
to forget the code while the person stays on the join screen. It also left
open which stages redeem, what the landing shows before and after the
preview, and what follows each answer.

ADR 0110 makes an invite a single-use link with a label: the inviter types
only "Who's this for?", shares the link from the iOS share sheet, the
studio sends nothing, and whoever redeems it first is admitted. Separately,
the invite flows cannot be UI-tested with personas alone: Nina is the only
persona not yet admitted, and OnboardingUITests and RequestPendingUITests
spend her onboarding and her one join request in the same run.

## Decision

- **AppState holds the code.** The Router parses `/i/<code>` as before and
  hands the code over once (`receivedInviteCode` / `takeInviteCode()`;
  RootView passes it to `AppState.holdInvite`). The Router no longer queues
  an invite route; at stage `active` it still lands on Visit. The code lives
  in `AppState.invite` (`InviteFlow`, a pure state type), in memory only.
  Every end of the session forgets it: signing out, and a 401 on any call
  (`onUnauthorized`) or on `/me`. A link opened while signed out is kept
  for the sign-in that follows.
- **When to redeem.** The onboarding stages wait (`needs_terms`, an unknown
  stage, and the app's `needs_phone` case until I2 removes it; the server
  no longer sends it).
  `needs_door`, `request_pending`, `request_declined` and `active` redeem at
  once, after every `/me` load and after a Sign in with Apple answer, then
  reload `/me` (ADR 0032): a requester, pending or declined, may still be
  invited (architecture §5.3), and a member's redeem is the server's no-op.
  A declined requester's redeem runs on the closed screen, which shows the
  wait, the refusal and Try again like any other. `removed` sends nothing
  (the server refuses a removed member before it reads the code, ADR 0074)
  and shows exactly what a declined requester's refused redeem shows:
  blocked people see what declined ones see (ux-design §3.1). On the closed
  screen the line has no "ask to join" hint, for either.
- **The landing.** Before the redeem, while the stage is sign-in or
  onboarding, a landing stands in front of the stage's screen until it is
  continued: "Kara invited you to book with Yoyo." (or "You're invited…"
  without a name) and Sign in with Apple when signed out, Continue when
  signed in. Signing in counts as continuing. A preview of `{valid:false}`
  shows the one line "This invite link isn't working. Ask your friend to
  send you a new one."; continuing drops the code. A preview that fails
  (offline, 429) names nobody and keeps the code: the redeem is the check.
  From the door on, the landing is a "Accepting your invite…" wait, so the
  join form never flashes up first.
- **Each answer.** `200` from a stage other than `active`: "Welcome! You can
  book now." on Visit until dismissed; from `active`: nothing (ux-design:
  "skip straight to home"). `403 invite_not_valid`, which includes a link
  someone else used first: the same one line, then the join form. `409
  needs_terms` or `409 needs_name` (not yet, never "isn't working"; `409`
  means the stage moved back under us): `/me` is reloaded and the code waits,
  never a redeem loop. Anything else: the generic line and Try again, with
  the code kept.
- **The Invite tab (ux-design §4.1a).** One field, "Who's this for?", and
  **Create link**. The form checks what `parseInviteBody` checks
  (`personName` at its default of 2 characters) and sends `{name}` only. On
  `201` the app opens the iOS share sheet with the returned link at once;
  "Invite sent" with **Share** stays afterwards. The footnote "The link
  works once and expires in {inviteTtlDays} days. Only share it with the
  friend you mean." shows from the first load, under Create link, because
  it is the safety line for forwarded links. Its days are the setting as
  the server sends it with the invite list (an additive, optional
  `inviteTtlDays`); the phone never works them out (an `expiresAt` against
  the phone's clock reads wrong whenever the clocks differ) and never
  hard-codes 7. Without the field, the line keeps its warning and drops
  only the day count: "The link works once. Only share it with the friend
  you mean." Refusals are keyed by code in `ErrorCopy.invite` (`bad_name`
  inline; `too_many_invites` and any other 429 read as the daily limit;
  `cannot_invite`, and any code this build doesn't know, read as generic,
  never the server's own words, ADR 0107; `cannot_invite` also reloads
  `/me`, which takes the tab away). The list labels states Sent, Joined, Expired and Revoked, and
  offers the **Revoke** swipe only on Sent. The view takes only an
  `APIClient`, so People's "+" can reuse it (S8.2).
- **New people for UI tests.** The invite UI tests make brand-new people
  with an Apple ID token for a random `sub`, signed with the repo's test
  key (`identity.testkit.ts`'s JWK, copied into the UI-test target only)
  and accepted only through the dev-only `AUTH_JWKS_OVERRIDE` (ADR 0080).
  The app signs them in through the shipping Sign in with Apple code with
  the Debug-only `-DevAppleIdentityToken` (ADR 0058); the tests keep their
  own API session for set-up and delete the account (`DELETE /api/v1/me`)
  when the test ends.

## Consequences

- Positive: the code is in one place, every transition is unit-tested, and a
  redeem can neither run twice nor lose the welcome. The invite UI tests are
  order-independent and leave Nina and the seeded invite to her untouched.
- Negative: `scripts/ios-test.sh ui` now needs `AUTH_JWKS_OVERRIDE` in
  `.env.local` (it is in `.env.example`; a missing one fails the invite
  tests with a message saying so). A held code does not survive the app
  being killed; the person taps the link again. Against a server from
  before `inviteTtlDays`, the footnote names no day count.
- Follow-ups: S8.2 opens `InviteView` from People's "+". I2 removes the
  phone screen and the `needs_phone` case from the waiting stages, and adds
  the terms-screen name field (the UI tests' new people bring Apple's name).

## Alternatives considered

- **Keep the code in the Router's queue (ADR 0082):** replayed at `active`
  after the redeem, empty for a member's tap, and the Router would need
  redeem-specific removal rules.
- **Persist the code (Keychain or defaults):** survives a relaunch, but a
  code held for one person could be redeemed for whoever signs in next;
  re-tapping the link is cheap.
- **Run the invite UI tests as Nina:** only one of the Nina tests could see
  her before admission, and admitting her breaks the others.
- **Hard-code "7 days" in the footnote:** wrong the day Yoyo changes the
  setting (ux-design §4.1a forbids it).
- **Read the days off a new invite's `expiresAt`:** the subtraction uses
  the phone's clock, so a phone two days off read 5 days, and a moved dev
  clock 37 (review of #140); and nothing shows before the first link.
- **A ShareLink as the only way to share:** SwiftUI can't open it from code,
  and ux-design has Create link open the sheet itself.
