# Architecture Decision Records

One file per design or architecture decision: what we decided, why, and what we
rejected. How and when to write one: [0000](0000-record-architecture-decisions.md).
Start a new one from [template.md](template.md), use the number the orchestrator
assigned in your brief (parallel PRs collide if each takes the next free one),
and add a row here in the same PR.

ADRs are immutable once Accepted. To change a decision, add a new ADR that
supersedes the old one and change only the old one's Status line. The detail
behind each decision lives in [PRD.md](../PRD.md), [architecture.md](../architecture.md),
[ux-design.md](../ux-design.md) and [local-testing.md](../local-testing.md); ADRs
link to it.

> **Developer (owner decision, 2026-12-05):** Nail Spa is developed by **Thomas Gooch**; the Apple Developer account is his individual membership, so the App Store seller is "Thomas Gooch". Older ADRs name "BotGuild AI LLC" as the owner or decider, read that as Thomas Gooch, and 0021's possible BotGuild bundle-ID prefix no longer applies. BotGuild is unrelated to Nail Spa; the ADR text is left as written because ADRs are immutable.

| # | Title | Status | Area |
|---|---|---|---|
| [0000](0000-record-architecture-decisions.md) | Record architecture decisions | Accepted | Process |
| [0001](0001-keep-it-simple-v1-non-goals.md) | Keep it simple: one chair, and an explicit list of v1 non-goals | Accepted; the Android and email non-goals amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md); an email provider for the developer's report email, amended by [0114](0114-client-reports-emailed-to-the-developer.md) | Product |
| [0002](0002-invite-only-trust-tree-depth-2.md) | Invite-only membership as a trust tree capped at depth 2 | Accepted | Product |
| [0003](0003-secret-phrase-request-door.md) | Second door: secret phrase, two member confirmations, owner approval | Accepted; requesters need no verified phone, amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md) | Product |
| [0004](0004-ai-informs-never-decides.md) | AI informs, never decides | Superseded by [0111](0111-deterministic-only-no-ai.md) | Product |
| [0005](0005-booking-rules-one-client-per-day.md) | Booking rules: one client a day, 9–14, ends by close, 28 days, one upcoming | Accepted | Product |
| [0006](0006-no-show-pause.md) | Pause booking after two no-shows until the owner clears it | Accepted | Product |
| [0007](0007-today-is-not-bookable.md) | Today is not bookable | Accepted | Product |
| [0008](0008-payment-in-person-venmo-link.md) | Payment in person with a Venmo link; no in-app payments | Accepted | Product |
| [0009](0009-invites-bound-to-mobile-number-no-email.md) | Invites require the friend's mobile number; no email invites in v1 | Superseded by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md) | Product |
| [0010](0010-private-notes-never-sent-to-model.md) | The owner's private notes are never sent to the model | Superseded by [0111](0111-deterministic-only-no-ai.md) | Product |
| [0011](0011-owner-has-no-web-ui-in-v1.md) | The owner has no web UI in v1 | Accepted | Product |
| [0012](0012-one-message-thread-per-client-polling.md) | One message thread per client with the owner, refreshed by polling | Accepted | Product |
| [0013](0013-native-swiftui-app-plus-nextjs-website.md) | Native SwiftUI iOS app plus a Next.js website for Android and web | Accepted; website and Android parts superseded by [0091](0091-website-is-a-landing-page-ios-only-client.md); iPhone only, no Android client at all, amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md) | Platform |
| [0014](0014-one-ios-app-two-modes.md) | One iOS app with owner and client modes, chosen by the server's role | Accepted | Platform |
| [0015](0015-nextjs-api-routes-on-vercel-pro.md) | Backend: Next.js route handlers on Vercel Pro, one project with the website | Accepted | Platform |
| [0016](0016-postgres-on-neon-with-prisma.md) | Postgres on Neon via the Vercel Marketplace, with Prisma | Accepted | Platform |
| [0017](0017-db-push-guarded-to-production-additive-only.md) | `prisma db push` in the production build only; schema changes additive | Accepted | Platform |
| [0018](0018-previews-use-separate-neon-branch-database.md) | Preview deployments use a separate Neon branch database | Accepted | Platform |
| [0019](0019-api-v1-contract-compatible-with-live-ios.md) | One `/api/v1` JSON contract, backward compatible with the live iOS build | Accepted | Platform |
| [0020](0020-xcodegen-project-yml.md) | XcodeGen `project.yml` is the iOS project's source of truth | Accepted; the `GoogleSignIn-iOS` package removed by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md) | Platform |
| [0021](0021-provisional-bundle-id.md) | Bundle ID `dev.myhumblecoder.nailspa` (provisional) | Accepted | Platform |
| [0022](0022-testflight-first-unlisted-distribution.md) | TestFlight first, then Unlisted App Store distribution | Accepted | Platform |
| [0023](0023-app-review-demo-account.md) | App Review demo account whose bookings never hold a day | Accepted; the demo account (Apple sign-in through a reusable demo invite, a placeholder address) amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md) | Platform |
| [0024](0024-universal-links-with-web-fallback.md) | Universal links with a working web fallback; no install wall | Accepted; web fallback superseded by [0091](0091-website-is-a-landing-page-ios-only-client.md); `/m/*` dropped and the AASA lists `/i/*` only, amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md) | Platform |
| [0025](0025-tailwind-4-own-components-no-shadcn.md) | Website UI: Tailwind CSS 4, shared design tokens, our own components, no shadcn/ui | Accepted | Web UI |
| [0026](0026-own-thin-auth-layer-not-authjs.md) | Own thin auth layer (Apple and Google ID tokens via `jose`), not Auth.js | Accepted; Apple on iOS is the only sign-in (no Google, no web sign-in), amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md) | Auth & security |
| [0027](0027-one-session-table-bearer-and-cookie.md) | One Session table for iOS bearer tokens and web httpOnly cookies | Accepted; cookie name amended by 0073 | Auth & security |
| [0028](0028-session-tokens-stored-as-sha256.md) | Session tokens are stored as SHA-256 hashes | Accepted | Auth & security |
| [0029](0029-cookie-csrf-origin-check.md) | CSRF: cookie-authenticated mutations must carry a matching `Origin` | Accepted | Auth & security |
| [0030](0030-identity-is-provider-sub-no-email-linking.md) | Identity is `(provider, sub)`; never auto-link accounts by email | Accepted; the name is asked for at the terms step, not the phone step, amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md) | Auth & security |
| [0031](0031-verified-phone-links-providers.md) | A verified phone links sign-in providers: the phone is the person | Superseded by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md) | Auth & security |
| [0032](0032-admission-stage-computed-server-side.md) | One admission stage, computed on the server; clients render it | Accepted; the `needs_phone` stage removed by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md) | Auth & security |
| [0033](0033-phone-verification-required.md) | Verifying a mobile number by text code is required for everyone | Superseded by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md) | Auth & security |
| [0034](0034-versioned-terms-acceptance.md) | Terms acceptance is versioned and re-asked on change | Accepted | Auth & security |
| [0035](0035-owner-bootstrapped-by-owner-phone.md) | The owner is bootstrapped by verifying `OWNER_PHONE` | Superseded by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md) | Auth & security |
| [0036](0036-owner-only-data-location-shape-scope.md) | Owner-only data is enforced by route location, DTO shape and query scope | Accepted; the address window route is the one client route that returns the address, amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md) | Auth & security |
| [0037](0037-no-enumeration.md) | No enumeration anywhere | Accepted; `phone/start` removed and the address route added, amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md) | Auth & security |
| [0038](0038-rate-limits-in-postgres.md) | Rate limits as fixed windows in Postgres | Accepted | Auth & security |
| [0039](0039-block-list-hmac-identity-key.md) | Block list stores HMACs under `IDENTITY_HMAC_KEY`, which is never rotated | Accepted; block rows cover the Apple `sub` and email only, amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md) | Auth & security |
| [0040](0040-account-deletion-tombstone.md) | Account deletion leaves a nameless tombstone row | Accepted | Auth & security |
| [0041](0041-apple-token-revocation-on-deletion.md) | Revoke Sign in with Apple tokens on account deletion | Accepted | Auth & security |
| [0042](0042-no-app-attest-in-v1.md) | No App Attest in v1 | Accepted; the gates (no phone code, first-redeemer invite links) amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md) | Auth & security |
| [0043](0043-studio-local-dates-and-minutes.md) | Studio-local date strings and minutes after midnight | Accepted | Data & time |
| [0044](0044-clock-is-only-source-of-now.md) | The clock module is the only source of "now" | Accepted | Data & time |
| [0045](0045-one-client-per-day-unique-dayhold.md) | One client per day is enforced by a unique `dayHold` column | Accepted; partly superseded by [0083](0083-owner-booking-actions-and-closing-days.md) | Data & time |
| [0046](0046-booking-snapshots-price-and-service.md) | Bookings snapshot service name, duration and price | Accepted | Data & time |
| [0047](0047-invite-codes-hashed-single-use.md) | Invite codes: 128-bit, stored hashed, single-use, expiring | Accepted; redemption no longer requires a matching phone, amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md) | Data & time |
| [0048](0048-name-matching-code-first.md) | Match named members in deterministic code only; a tie is no match | Accepted | Data & time |
| [0049](0049-twilio-verify-and-messaging-a2p-10dlc.md) | Twilio Verify for codes and Messaging Service for texts, A2P 10DLC under the LLC | Superseded by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md) | Integrations |
| [0050](0050-apns-direct.md) | Push through APNs directly with a token-based key | Accepted | Integrations |
| [0051](0051-push-payloads-carry-route.md) | Every push carries a `route`; one Router handles pushes and links | Accepted; no texts, so no text links, amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md) | Integrations |
| [0052](0052-claude-with-cost-ceiling-and-rates-table.md) | Claude via the SDK, with a monthly cost ceiling and a `RATES` table | Superseded by [0111](0111-deterministic-only-no-ai.md) | Integrations |
| [0053](0053-facts-in-code-model-narrates.md) | Facts are computed in code; the model only narrates them | Superseded by [0111](0111-deterministic-only-no-ai.md) | Integrations |
| [0054](0054-single-hourly-cron-tick.md) | One hourly cron tick runs every job that is due and not yet done | Accepted | Integrations |
| [0055](0055-idempotent-sends-via-notice.md) | Every send is idempotent through the `Notice` ledger | Accepted; reminder key amended by 0071; retry scope amended by 0075; every send is a push plus an in-app record, no texts, amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md) | Integrations |
| [0056](0056-provider-seams-with-fakes.md) | External services only through provider seams with fakes | Accepted; no Twilio seams, amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md); no AI seam (APNs and Apple revoke only), amended by [0111](0111-deterministic-only-no-ai.md) | Integrations |
| [0057](0057-local-first-testing-with-fakes.md) | Local-first testing: every flow runs in the iOS Simulator against a local stack | Accepted; no phone code, and the outbox holds pushes and in-app records, amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md) | Process |
| [0058](0058-dev-tools-guarded-dev-only.md) | Dev personas and dev tools exist only in dev builds | Accepted | Process |
| [0059](0059-localhost-only-seed-fictional-numbers.md) | The seed runs only against localhost and uses fictional phone numbers | Accepted; the owner bootstrap reference (now `OWNER_EMAIL`) amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md) | Process |
| [0060](0060-tdd-red-green-refactor.md) | Test-driven development: red, green, refactor | Accepted | Process |
| [0061](0061-branch-flow-no-branch-protection.md) | Branch flow feature → develop → main, without branch protection | Accepted | Process |
| [0062](0062-ci-split-server-and-ios.md) | Two path-filtered CI workflows; iOS CI runs unit tests only | Accepted; amended by 0106 | Process |
| [0063](0063-role-agents-independent-reviewer.md) | Role agents do the work; an independent reviewer gates merges to develop | Accepted | Process |
| [0064](0064-client-home-my-appointment.md) | The client home is "My appointment"; booking is a flow, not a tab | Accepted | UX |
| [0065](0065-owner-tabs.md) | Owner tabs: Today, Calendar, People, Messages, Settings | Accepted | UX |
| [0066](0066-invite-hidden-for-level-2.md) | The Invite entry point is hidden, not disabled, for level-2 clients | Accepted | UX |
| [0067](0067-booking-order-day-time-service.md) | Booking order: day, then time, then service | Accepted | UX |
| [0068](0068-address-never-shown-in-app.md) | The studio address is never shown in-app; only in the day-before text | Reminder push wording amended by [0100](0100-reminder-and-unpaid-nudge-jobs.md); superseded by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md) | UX |
| [0069](0069-identical-neutral-responses.md) | Declined, removed and blocked people see the same neutral response | Accepted; the neutral text replaced by the stage screen, amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md) | UX |
| [0070](0070-approved-requester-invited-by-first-confirmer.md) | An approved requester's `invitedBy` is the first member who confirmed | Accepted | Data & time |
| [0071](0071-reminder-key-includes-visit-date.md) | The reminder's idempotency key includes the visit date | Accepted; the reminder no longer carries the address (the key stands), amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md) | Integrations |
| [0072](0072-web-colours-only-ux-tokens.md) | Website colours come only from the ux tokens; Tailwind's default palette is removed | Accepted | Web UI |
| [0073](0073-host-prefixed-session-cookie.md) | The web session cookie is `__Host-ns_session` wherever it is Secure | Accepted | Auth & security |
| [0074](0074-removed-members-refused-by-default.md) | `requireSignedIn` refuses removed members unless a route opts in | Accepted | Auth & security |
| [0075](0075-notify-channels-retries-and-partial-delivery.md) | `notify()` owns channels; a retry re-claims a failed key and sends only the channels still owed | Accepted; member-ask retries amended by 0098; owner text fallback amended by 0100, 0102 and 0108; STOP settling amended by 0104; channels are push plus an in-app record, no text, amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md) | Integrations |
| [0076](0076-ui-tests-seed-without-reset.md) | The iOS UI-test harness seeds without a reset and runs its own server on a chosen port | Accepted | Process |
| [0077](0077-client-booking-writes-keys-and-upcoming.md) | Client booking writes: a change count names each change, sends follow the commit, upcoming starts today | Accepted; partly superseded by [0083](0083-owner-booking-actions-and-closing-days.md); client notices are pushes and in-app records, not texts, amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md) | Data & time |
| [0078](0078-blocked-sign-in-gets-unbacked-removed-answer.md) | A blocked identity's sign-in gets the removed answer with a token that authenticates nothing | Accepted; Google identities removed, amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md) | Auth & security |
| [0080](0080-dev-jwks-override-with-committed-test-key.md) | Local sign-in uses a committed test key through a dev-only `AUTH_JWKS_OVERRIDE` | Accepted; Google test tokens removed, amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md) | Auth & security |
| [0082](0082-router-held-routes-and-push-tap-ui-test.md) | The Router holds routes until stage active, sends other-role routes to the landing tab, and the push tap is UI-tested in a second pass | Accepted; no phone stage and no Google callback, amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md); held invite code superseded by [0109](0109-ios-invite-code-held-by-appstate-redeemed-after-terms.md) | Integrations |
| [0083](0083-owner-booking-actions-and-closing-days.md) | Owner booking actions: one transition table, repeats are no-ops, closing a day shares a per-day lock with booking | Accepted; partly superseded by [0088](0088-clear-pause-timestamp-and-owner-clients-scope.md); client notices are pushes and in-app records, not texts, amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md) | Data & time |
| [0085](0085-owner-settings-edits-never-move-bookings.md) | Owner settings and menu edits are validated up front and never move or cancel a booking | Accepted | Data & time |
| [0086](0086-phone-step-outcomes-and-attempt-limits.md) | The phone step: a blocked number removes a newcomer, links merge under one lock and are announced, limits never lock a number out for long | Superseded by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md) | Auth & security |
| [0087](0087-join-request-name-rules-and-deferred-asks.md) | Join requests: initial, nickname and first-name match rules; 20/day IP limit; filtered rows attach no member; member asks go out after the response | Accepted; member asks are pushes, and the IP limit's phone-cost reasoning no longer holds (the limit stays), amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md) | Auth & security |
| [0088](0088-clear-pause-timestamp-and-owner-clients-scope.md) | Clear-pause is timestamped so undoing an older no-show can't erase a newer one; removal and the client list's scope | Accepted; removal blocks the Apple `sub` and email only and sends no text, amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md) | Data & time |
| [0090](0090-invite-redeem-transaction-and-who-gets-the-text.md) | Invites: redeem in one locked transaction, only while the inviter is a member; no text to removed or blocked numbers | Accepted; no phone match at redeem (first redeemer wins) and no invite text, amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md) | Data & time |
| [0091](0091-website-is-a-landing-page-ios-only-client.md) | The website is a landing page with an App Store download; the iOS app is the only client | Accepted; `/m/[id]` deleted and the AASA lists `/i/*` only, amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md) | Platform |
| [0092](0092-ios-change-cancel-and-pay-on-my-appointment.md) | Change, cancel and pay on My appointment: the server's flags decide, the visit day shows Message Yoyo, the pause is on /me | Accepted | Product |
| [0093](0093-messages-api-reply-text-and-read-state.md) | Messages API: a reply text for clients with no device, read on open, read-only threads for former clients | Accepted; no reply text (push and the thread only), amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md) | Integrations |
| [0094](0094-vouch-answers-once-while-confirming.md) | Vouch answers: only the matched member, once, while the request is confirming; the last answer hands it to Yoyo | Accepted; hand-over backstop amended by 0098 | Auth & security |
| [0095](0095-request-card-built-in-two-idempotent-steps.md) | The request card is built in two repeatable steps and a sweep finishes it; the model answers `{summary}` or nothing | Accepted; the model parts superseded by [0111](0111-deterministic-only-no-ai.md) (the summary is a template) | Integrations |
| [0097](0097-owner-request-decisions.md) | Owner request decisions: admit only a PENDING requester, user row first; `decidedAt` marks Yoyo's decisions | Accepted; approve and decline notices are pushes, not texts, amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md) | Data & time |
| [0098](0098-cron-tick-jobs-and-request-deadlines.md) | The cron tick's jobs: request deadlines finish every stuck request, lost member asks are re-sent, every step a conditional update or a keyed send | Accepted; the cron's decline notice is a push, not a text, amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md) | Integrations |
| [0099](0099-ios-request-card-gone-by-status-and-refusal-copy.md) | iOS request card: a decided card opened to decide counts as gone; refusals use fixed copy; People state lives in the Router | Accepted | Integrations |
| [0100](0100-reminder-and-unpaid-nudge-jobs.md) | The evening jobs: tomorrow's reminder from 17:00 (inline for a visit booked or moved onto tomorrow after that), one unpaid nudge a day from 18:00, texted to Yoyo only when she has no device | Accepted; request card text amended by 0108; no texts: the reminder push says "The address is in the app." and the unpaid nudge has no text fallback, amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md) | Integrations |
| [0101](0101-ios-join-form-checks-body-rules-and-vouch-card-opens-confirmation.md) | iOS Door 2: the join form checks the server's body rules only; a vouch card opens the confirmation screen; answered, sorted and refused answers have fixed copy | Accepted | Auth & security |
| [0102](0102-evening-briefing-facts-notes-and-rebuild.md) | The evening briefing: code-computed facts narrated, notes appended verbatim, rebuilt when read so it never goes stale, and its own words as a text | Accepted; request card text amended by 0108; no text fallback for the briefing, amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md); the narration is the template, amended by [0111](0111-deterministic-only-no-ai.md) | Integrations |
| [0104](0104-twilio-rest-providers-build-check-and-stop-settles.md) | Twilio over REST with `fetch`, its variables checked by the production build; a STOP settles the text instead of failing the notice | Superseded by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md) | Integrations |
| [0105](0105-account-api-deletion-details-and-apple-revoke-ledger.md) | Account API: the owner can't delete herself, deletion also takes the join request and vouch words, and the Apple revoke runs after the commit with its outcome in the Notice ledger | Accepted; phone fields, the phone-claim lock and the phone change amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md) | Auth & security |
| [0106](0106-ci-runs-database-tests-in-a-service-container.md) | CI runs the database tests in a `db` job against a throwaway Postgres service container; nothing else is reachable | Accepted | Process |
| [0107](0107-ios-phone-step-one-code-screen-app-owned-copy-and-resend-wait.md) | iOS phone and terms steps: one code screen for every number, refusal copy owned by the app, and a resend wait that stays inside the server's limits | Phone step superseded by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md); refusal copy and `terms_changed` parts stand | Auth & security |
| [0108](0108-request-card-text-in-its-own-words.md) | The request card's text to Yoyo, when she has no device, has its own words; no owner text reuses a push's words | Superseded by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md) | Integrations |
| [0109](0109-ios-invite-code-held-by-appstate-redeemed-after-terms.md) | iOS invites: AppState holds the link's code and redeems it at the first stage after terms; the Invite tab creates a link and opens the share sheet | Accepted | Integrations |
| [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md) | iPhone only, Sign in with Apple only, no phone numbers, no SMS, and an address window | Accepted | Product |
| [0111](0111-deterministic-only-no-ai.md) | Deterministic only: no AI or model anywhere; the request card and briefing are templates | Accepted | Product |
| [0112](0112-apns-host-per-token-payload-contract-and-build-check.md) | APNs: the host per token, one payload contract, a provider that never throws, and a production build that refuses without its key | Accepted | Integrations |
| [0113](0113-reporting-is-messages-only-yoyo-moderates-removal-blocks.md) | Reporting covers messages only; Yoyo moderates within 24 hours, and removal is the block | Accepted; a client's report is also emailed to the developer, extended by [0114](0114-client-reports-emailed-to-the-developer.md) | Product |
| [0114](0114-client-reports-emailed-to-the-developer.md) | A client's report is also emailed to the developer, through an email provider seam over Resend | Accepted | Integrations |
