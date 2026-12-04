# 0110. iPhone only, Sign in with Apple only, no phone numbers, no SMS, and an address window

- Status: Accepted
- Date: 2026-12-04
- Deciders: Owner (BotGuild AI LLC; approved the plan and every recommended answer, Q1–Q14, on 2026-12-04), orchestrator
- Supersedes: [0009](0009-invites-bound-to-mobile-number-no-email.md), [0031](0031-verified-phone-links-providers.md), [0033](0033-phone-verification-required.md), [0035](0035-owner-bootstrapped-by-owner-phone.md), [0049](0049-twilio-verify-and-messaging-a2p-10dlc.md), [0068](0068-address-never-shown-in-app.md), [0086](0086-phone-step-outcomes-and-attempt-limits.md), [0104](0104-twilio-rest-providers-build-check-and-stop-settles.md), [0108](0108-request-card-text-in-its-own-words.md), in full; and [0107](0107-ios-phone-step-one-code-screen-app-owned-copy-and-resend-wait.md) in part: its phone step goes, while its rule that the app owns refusal copy in `ErrorCopy.swift`, keyed by error code, and its `terms_changed` reload rule stand.
- Amends: [0001](0001-keep-it-simple-v1-non-goals.md), [0003](0003-secret-phrase-request-door.md), [0013](0013-native-swiftui-app-plus-nextjs-website.md), [0020](0020-xcodegen-project-yml.md), [0023](0023-app-review-demo-account.md), [0024](0024-universal-links-with-web-fallback.md), [0026](0026-own-thin-auth-layer-not-authjs.md), [0030](0030-identity-is-provider-sub-no-email-linking.md), [0032](0032-admission-stage-computed-server-side.md), [0036](0036-owner-only-data-location-shape-scope.md), [0037](0037-no-enumeration.md), [0039](0039-block-list-hmac-identity-key.md), [0042](0042-no-app-attest-in-v1.md), [0047](0047-invite-codes-hashed-single-use.md), [0051](0051-push-payloads-carry-route.md), [0055](0055-idempotent-sends-via-notice.md), [0056](0056-provider-seams-with-fakes.md), [0057](0057-local-first-testing-with-fakes.md), [0059](0059-localhost-only-seed-fictional-numbers.md), [0069](0069-identical-neutral-responses.md), [0071](0071-reminder-key-includes-visit-date.md), [0075](0075-notify-channels-retries-and-partial-delivery.md), [0077](0077-client-booking-writes-keys-and-upcoming.md), [0078](0078-blocked-sign-in-gets-unbacked-removed-answer.md), [0080](0080-dev-jwks-override-with-committed-test-key.md), [0082](0082-router-held-routes-and-push-tap-ui-test.md), [0083](0083-owner-booking-actions-and-closing-days.md), [0087](0087-join-request-name-rules-and-deferred-asks.md), [0088](0088-clear-pause-timestamp-and-owner-clients-scope.md), [0090](0090-invite-redeem-transaction-and-who-gets-the-text.md), [0091](0091-website-is-a-landing-page-ios-only-client.md), [0093](0093-messages-api-reply-text-and-read-state.md), [0097](0097-owner-request-decisions.md), [0098](0098-cron-tick-jobs-and-request-deadlines.md), [0100](0100-reminder-and-unpaid-nudge-jobs.md), [0102](0102-evening-briefing-facts-notes-and-rebuild.md), [0105](0105-account-api-deletion-details-and-apple-revoke-ledger.md). The rest of each stands.
- Related: [PRD §2–§4, §7, §8, §10, §11](../PRD.md), [architecture §2](../architecture.md#2-authentication), [§3](../architecture.md#3-authorization), [§5.3](../architecture.md#53-invites), [§9](../architecture.md#9-notifications), [ux-design §4.1](../ux-design.md#41-invite-accept), [§6](../ux-design.md#6-copy), [0017](0017-db-push-guarded-to-production-additive-only.md), [0019](0019-api-v1-contract-compatible-with-live-ios.md), [0050](0050-apns-direct.md)

## Context

The v1 plan bound every person to a verified US mobile number: invites were
texted to a number and redeemable only by whoever verified it (0009), the
phone linked sign-in providers (0031), the owner was found by her number
(0035), and every client notice was a text (0049). That brings Twilio Verify,
a Messaging Service, A2P 10DLC registration under the LLC, STOP handling,
text fallbacks for each owner alert, and a phone step in onboarding. It also
kept Google sign-in and a web flow for Android and laptop users, which the
owner already cut back to a landing page (0091).

The owner expects the client pool to be close friends and their
acquaintances, all on iPhone. Nothing has shipped: `main` is the initial
commit and there has been no TestFlight build, so the API contract
([0019](0019-api-v1-contract-compatible-with-live-ios.md)) binds nobody yet.
The owner approved this plan with every recommended answer on 2026-12-04.

## Decision

### 1. iPhone only; no Android

We will serve clients only through the iOS app. The website shrinks to:

- the legal pages `/privacy`, `/terms` and `/support`;
- the invite landing page `/i/[code]`, which says "Get the app";
- the AASA file at `/.well-known/apple-app-site-association`, listing `/i/*` only;
- `/`, which stays the App Store landing and marketing URL (Q12).

There is no web booking, joining or account. `/m/[id]` is deleted. The web
session cookie and the CSRF `Origin` check stay as they are (Q13): they cost
nothing and keep a web client possible later.

### 2. Sign in with Apple only

We will remove Google everywhere: the iOS button and SDK, the
`/api/v1/auth/google` route, the web sign-in routes, the `google` identity
kind in `identity.ts`, `nativeSignIn.ts`, removal, join requests and the
block list, and the `AUTH_GOOGLE_*` variables. Identity stays
`(provider, sub)` with `provider = "apple"` ([0030](0030-identity-is-provider-sub-no-email-linking.md)).

**Owner bootstrap (Q1).** While no `OWNER` exists, the first sign-in whose
Apple-verified email equals `OWNER_EMAIL` (compared normalised) becomes the
`OWNER`, `ACTIVE`, depth 0. If Yoyo signs in with Hide My Email, the fallback
is `OWNER_APPLE_SUB`, matched against the token's `sub`. The check and the
promotion run under one Postgres advisory lock, which moves out of
`accountLink.ts` (deleted with the phone step). Once an owner exists, both
variables are inert. This is not account linking by email: it promotes the
signing-in user and never merges two users.

**Names (Q2, as revised by the owner's follow-up ruling).** The name comes
from Apple's `fullName` at first authorization. If it is missing, the terms
screen asks for it: the field is required, prefilled with any name the server
already holds, and saved through `PATCH /api/v1/me` before accepting.
`Invite.inviteeName` is only the inviter's label, which Yoyo sees; there is
no name-at-redeem step. There is no new stage.

### 3. No phone numbers

- **No verification code and no phone field.** `phone/start` and
  `phone/check` are deleted, and so is the `needs_phone` stage. The order is
  sign in → terms → admitted. Users at `needs_phone` exist only in local or
  preview data; they move on to the next stage with no migration (Q3).
- **An invite is a single-use link that expires after 7 days (setting).** The inviter
  gives only a name (Q6: `Invite.inviteeName` stays the inviter's label, "Who's
  this for?") and shares the link through the iOS share sheet. Nothing is
  sent by the server. Whoever redeems it first, inside the existing locked
  transaction ([0090](0090-invite-redeem-transaction-and-who-gets-the-text.md)),
  is admitted at the inviter's depth + 1. Redeem no longer compares a phone.
  `POST /invites` accepts `{name}` and ignores a `phone` key, leniently.
- **Who redeemed an invite (Q5).** Yoyo gets an owner-only push naming the new
  member and the inviter ("New member: Lee, via Kara").
- **Blocking covers the Apple `sub` and the email only.** Existing `phone` and
  `google` rows in `BlockedIdentity` stay but go inert: nothing writes or
  checks those kinds again. [0039](0039-block-list-hmac-identity-key.md)'s key rules are unchanged.
- **Join requests (Q4)** keep the two typed member names and the same
  no-enumeration answer, and the existing rate limits (`join-request:ip` 20
  a day).
- **No phone calls (Q9).** Yoyo reaches a client by in-app message only.
- **No App Attest and no DeviceCheck.** A removed person could return with a
  new Apple ID (accepted below).

### 4. No SMS and no Twilio

- Every notification is an **APNs push plus an in-app record**.
- **The in-app record (Q7)** is a system line in the client's thread with Yoyo.
  `Message` gains `system Boolean @default(false)` and `noticeKey String?
  @unique` (additive). The `noticeKey` is the `Notice` key, so a retried
  notice never writes a second line. System lines are excluded from unread
  counts, and Yoyo sees them in the thread too. A removed or declined
  person's record is their stage screen, not a thread.
- **Owner alerts are push-only (a refinement of Q7).** Yoyo's alerts (new
  request card, new member, bookings, cancellations, messages, briefing,
  unpaid nudge) get no in-app record line: her own screens (Today, Calendar,
  People › Requests, Messages, the briefing) are her record.
- **Notifications off (Q8).** Accepted. The app asks for permission early:
  when the person sends a join request or redeems an invite, after
  admission, or at the first booking, whichever comes first, so the approval
  and decline pushes have somewhere to go. It shows a "Notifications are off"
  banner while they are off.
- We will remove the Twilio providers (`twilioVerify.ts`, `twilioSms.ts`),
  their fakes and env checks (including `scripts/vercel-build.mjs`), STOP and
  opt-out handling, every text fallback, the outbox's text and code kinds,
  and the `SMS_PROVIDER` and `TWILIO_*` variables. The `sms` channel leaves
  `notify()`; `Notice.channel` is a string, so only code changes.

### 5. The address window

- A confirmed client sees a **"Show address"** control on their booking from
  **17:00 studio time the day before** the visit until **23:59 on the visit
  day**. "Confirmed" means `status` is `BOOKED`, or `COMPLETED` on the visit
  day. A visit booked or moved onto tomorrow after 17:00 shows the control at
  once (Q11).
- `src/lib/addressWindow.ts` is pure: it takes the booking, `now` (from
  `clock.ts`) and the settings, and decides with `studioDateAndMinute`. It
  shares `REMINDER_HOUR` with the reminder job, so the push and the window
  open together. `BookingDto` gains `canShowAddress` (additive).
- `GET /api/v1/bookings/[id]/address` is guarded by `requireMember` and scoped
  to the caller. It answers `200 {address, addressNote}` with `Cache-Control:
  private, no-store` inside the window, and one identical `404 {error:
  "not_found"}` for every refused case (not theirs, missing, not confirmed,
  outside the window, no address set). The address is never logged.
- **The demo account is exempt from the window** (Q10, owner's follow-up
  ruling). For an `isDemo` user, `canShowAddress` is true for any upcoming
  `BOOKED` visit (not cancelled or a no-show, dated today or later) at any
  time of day, whether or not Yoyo has set an address, and the route answers
  the fixed placeholder `DEMO_ADDRESS`. The demo account never sees the real
  address. Real clients keep the strict 17:00 window.
- For real clients the control is hidden when no address is set. The address
  is **never in a push**: the reminder push and its record line both say
  "The address is in the app." It never goes into Add to Calendar.
- This supersedes [0068](0068-address-never-shown-in-app.md).

### Other owner answers

- **App Review demo (Q10).** A reusable demo invite code, written in the
  review notes and recreated before each submission by an owner-run script
  that refuses a local database. Whoever redeems it becomes `isDemo` (demo
  bookings still never hold a day, [0023](0023-app-review-demo-account.md)).
  It is the one exception to single use; how it is stored is that story's
  design, and must be additive.
- **Q13** keeps the web cookie and CSRF code. **Q14** approves the rule-line
  changes in `AGENTS.md`, `.claude/agents/*` and `README.md` in this PR.

### Schema

No change that isn't additive ([0017](0017-db-push-guarded-to-production-additive-only.md)).
`Invite.toPhone` stays required and is written `""` (the precedent is
[0105](0105-account-api-deletion-details-and-apple-revoke-ledger.md)).
`User.phone`, `phoneVerifiedAt` and `smsOptedOutAt` stay, unused.
`BlockedIdentity.kind` and `Notice.channel` are strings, so only code changes.
The only new columns are `Message.system` and `Message.noticeKey`.

## Consequences

- Positive: no Twilio account, A2P 10DLC registration, per-message cost or
  SMS-pumping exposure; one sign-in provider; an onboarding with one fewer
  step; one channel table (push + record) instead of three variants per
  event; the address is reachable on the day it's needed and never sits in
  a text history.
- Negative, accepted by the owner:
  - **Re-entry with a new Apple ID.** A removed person can create another
    Apple ID and ask to join again, or be invited again. Only their old `sub`
    and email are blocked. Guessing the phrase now costs an Apple ID, not a
    verified phone number.
  - **Forwarded invite links.** A link admits whoever redeems it first, so a
    forwarded or leaked link admits a stranger. The link is single-use,
    expires in 7 days, can be revoked, and Yoyo is told who joined via whom
    (Q5), so she can remove them.
  - **No reach outside the app.** A client with notifications off sees
    reminders, cancellations and approvals only when they open the app. There
    is no text fallback and no phone call.
  - Android users and people without an iPhone cannot be clients.
- Follow-ups: the PR sequence in the pivot plan (S1 Google removed, S2 invite
  links, S4 the address window, S3 no phone step, S5a push + record, S6 no
  Twilio, S7 no phones in owner DTOs, W1 the reduced website, I1–I5 on iOS,
  S8 the demo invite script). Until each lands, the code still does what the
  superseded ADRs say; `docs/local-testing.md` and `.env.example` change with
  each code PR.
- **The compatibility constraint binds again at the first TestFlight upload
  (#56).** Until then removals are free; every removal (Google routes, the
  phone routes, `phoneMasked`, `/m/[id]`, text-only fields) must land before
  that upload. From then on [0019](0019-api-v1-contract-compatible-with-live-ios.md)
  applies in full.

## Alternatives considered

- **Keep Twilio Verify only** (a phone code at onboarding, no texts):
  keeps the A2P and Verify costs and the onboarding step to bind invites to a
  number, for a pool of friends the owner already trusts. Rejected.
- **Address only by text** (keep [0068](0068-address-never-shown-in-app.md)):
  needs the whole Messaging Service for one message a visit. Rejected.
- **Address in a push**: a lock-screen preview shows it to anyone near the
  phone, and pushes are kept by the system. Rejected.
- **DeviceCheck** to stop a removed person returning on the same iPhone: it
  stops only that device, needs a server key and per-device state, and the
  owner accepts the risk for this pool. Rejected.
