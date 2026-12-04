# 0109. iOS invites: AppState holds the link's code and redeems it at the first stage after terms; UI tests sign new people in with the dev Apple key

- Status: Accepted
- Date: 2026-12-04
- Deciders: iOS engineer (S6.3), orchestrator
- Related: [ux-design §4.1](../ux-design.md#41-invite-accept-ios-without-the-app-the-link-shows-the-landing-page-32), [ux-design §5](../ux-design.md#5-states), [architecture §2.5](../architecture.md#25-admission-state-machine), [§5.3](../architecture.md#53-invites), [§10.4](../architecture.md#104-links), [§14.8](../architecture.md#148-ios-tests), [0009](0009-invites-bound-to-mobile-number-no-email.md), [0024](0024-universal-links-with-web-fallback.md), [0032](0032-admission-stage-computed-server-side.md), [0037](0037-no-enumeration.md), [0058](0058-dev-tools-guarded-dev-only.md), [0066](0066-invite-hidden-for-level-2.md), [0080](0080-dev-jwks-override-with-committed-test-key.md), [0082](0082-router-held-routes-and-push-tap-ui-test.md)

## Context

ADR 0024 says an invite code opened signed out is held through sign-in,
phone and terms and then redeemed; ADR 0082 kept it readable in the
Router's queue of held routes (`pendingInviteCode`) for that step. Building
the step showed the queue is the wrong home: it is replayed and emptied when
the screen reaches stage `active`, which is exactly when the redeem has just
happened, so the code would be handed over a second time; a link tapped by
someone already past terms is never queued at all; and a refused redeem has
to forget the code while the person stays on the join screen. It also left
open which stages redeem, what the landing shows before and after the
preview, and what follows each answer. Separately, the invite flows cannot
be UI-tested with personas alone: an invite works only for the number it
was sent to (ADR 0009), Nina is the only persona still at the phone step,
and OnboardingUITests and RequestPendingUITests spend her phone step and her
one join request in the same run.

## Decision

- **AppState holds the code.** The Router parses `/i/<code>` as before and
  hands the code over once (`receivedInviteCode` / `takeInviteCode()`;
  RootView passes it to `AppState.holdInvite`). The Router no longer queues
  an invite route; at stage `active` it still lands on Visit. The code lives
  in `AppState.invite` (`InviteFlow`, a pure state type), in memory only.
  Every end of the session forgets it: signing out, and a 401 on any call
  (`onUnauthorized`) or on `/me`. A link opened while signed out is kept
  for the sign-in that follows.
- **When to redeem.** `needs_phone`, `needs_terms` (and an unknown stage)
  wait. `needs_door`, `request_pending`, `request_declined` and `active`
  redeem at once, after every `/me` load, then reload `/me` (ADR 0032): a
  requester, pending or declined, may still be invited (architecture §5.3),
  and a member's redeem is the server's no-op. A declined requester's
  redeem runs on the closed screen, which shows the wait, the refusal and
  Try again like any other. `removed` sends nothing (the server refuses a
  removed member before it reads the code, ADR 0074) and shows exactly what
  a declined requester's refused redeem shows: blocked people see what
  declined ones see (ux-design §3.1). On the closed screen the line has no
  "ask to join" hint, for either.
- **The landing.** Before the redeem, while the stage is sign-in, phone or
  terms, a landing stands in front of the stage's screen until it is
  continued: "Kara invited you to book with Yoyo." (or "You're invited…"
  without a name) and the sign-in choices when signed out, Continue when
  signed in. Signing in counts as continuing. A preview of `{valid:false}`
  shows the one line "This invite link isn't working. Ask your friend to
  send you a new one."; continuing drops the code. A preview that fails
  (offline, 429) names nobody and keeps the code: the redeem is the check.
  From the door on, the landing is a "Accepting your invite…" wait, so the
  join form never flashes up first.
- **Each answer.** `200` from a stage other than `active`: "Welcome! You can
  book now." on Visit until dismissed; from `active`: nothing (ux-design:
  "skip straight to home"). `403 invite_not_valid`: the same one line, then
  the join form. `409 needs_phone` / `needs_terms`: `/me` is reloaded and the
  code waits (never a redeem loop). Anything else: the generic line and Try
  again, with the code kept.
- **The Invite tab.** The form checks what `parseInviteBody` checks, in its
  order (phone required, US mobile, `personName` at its default of 2
  characters); refusals are keyed by code
  in `ErrorCopy.invite` (`too_many_invites` and any other 429 read as the
  daily limit; `cannot_invite` reads as generic and reloads `/me`, which
  takes the tab away). Every accepted invite shows "Invite sent" with Share,
  whoever the number belongs to (ADR 0037). The list labels states Sent,
  Joined, Expired and Cancelled (not "revoked", ux-design §6.3), and offers
  the swipe only on Sent. The view takes only an `APIClient`, so People's
  "+" can reuse it (S8.2).
- **New people for UI tests.** The invite UI tests sign a brand-new person
  in through `POST /api/v1/auth/apple` with an ID token they sign with the
  repo's test key (`identity.testkit.ts`'s JWK, copied into the UI-test
  target only), accepted only through the dev-only `AUTH_JWKS_OVERRIDE`
  (ADR 0080). The app adopts that session through the Debug-only
  `-UITestSessionToken` launch argument (`NailSpa/Dev/`, ADR 0058). Each
  person gets a random `555` number and is deleted (`DELETE /api/v1/me`)
  when the test ends.

## Consequences

- Positive: the code is in one place, every transition is unit-tested, and a
  redeem can neither run twice nor lose the welcome. The invite UI tests are
  order-independent and leave Nina and the seeded invite to her untouched.
- Negative: `scripts/ios-test.sh ui` now needs `AUTH_JWKS_OVERRIDE` in
  `.env.local` (it is in `.env.example`; a missing one fails the invite
  tests with a message saying so). A held code does not survive the app
  being killed; the person taps the link again.
- Follow-ups: S8.2 opens `InviteView` from People's "+". The literal
  Nina + `DEVINVITE…` walk-through stays a hand check in the Simulator.

## Alternatives considered

- **Keep the code in the Router's queue (ADR 0082):** replayed at `active`
  after the redeem, empty for a member's tap, and the Router would need
  redeem-specific removal rules.
- **Persist the code (Keychain or defaults):** survives a relaunch, but a
  code held for one person could be redeemed for whoever signs in next;
  re-tapping the link is cheap.
- **Run the invite UI tests as Nina:** only one of the three Nina tests
  could see her at the phone step, and admitting her breaks the other two.
- **A dev route that creates throwaway users:** a server change for a test
  need the existing dev Apple key already meets.
