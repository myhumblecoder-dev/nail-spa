# 0114. A client's report is also emailed to the developer, through an email provider seam over Resend

- Status: Accepted; the email is now the only alert for a client's report, and the demo account's report is emailed too, marked, amended by [0115](0115-reports-email-only-demo-reports-emailed-demo-accounts-removable-by-script.md); the email is sent after the response and a failed one is resent by the tick, amended by [0117](0117-notice-stores-its-payload-and-the-tick-retries-failed-and-stuck-sends.md)
- Date: 2026-12-05
- Deciders: Owner (Thomas Gooch; chose "email a support address" on 2026-12-05, issue #163), orchestrator
- Related: extends [0113](0113-reporting-is-messages-only-yoyo-moderates-removal-blocks.md); [0001](0001-keep-it-simple-v1-non-goals.md), [architecture §8.5](../architecture.md#85-schema-changes-and-deploys), [§8.6](../architecture.md#86-moderation-reporting-messages-app-store-guideline-12), [§9](../architecture.md#9-notifications), [§14.5](../architecture.md#145-provider-seams-and-fakes), [0037](0037-no-enumeration.md), [0055](0055-idempotent-sends-via-notice.md), [0056](0056-provider-seams-with-fakes.md), [0075](0075-notify-channels-retries-and-partial-delivery.md), [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md), [0111](0111-deterministic-only-no-ai.md), [0112](0112-apns-host-per-token-payload-contract-and-build-check.md)
- Amends: [0001](0001-keep-it-simple-v1-non-goals.md) (its "email, no provider in v1" non-goal: there is now an email provider, used only for the developer's report email; no user is ever emailed). The rest stands.

## Context

Under [0113](0113-reporting-is-messages-only-yoyo-moderates-removal-blocks.md)
a client's report goes only to Yoyo. But a client can only report Yoyo's own
messages, so the one person told about a report is the person reported. The
log line 0113 relies on expires within days, and nobody is paged by it. For
App Store guideline 1.2 a report has to reach someone who can act on it,
with contact information in the app. The owner weighed three options in
issue #163 (email a support address; Yoyo only plus a daily log check; an
in-app list only the developer opens) and chose email.

## Decision

- **A client's report is also emailed to the developer**, at the support
  address `SUPPORT_EMAIL` in `src/lib/contact.ts` (the address `/support`
  and App Store Connect show). Yoyo still gets her push, as in 0113. Yoyo's
  own reports stay a record only: no push and no email. While
  `SUPPORT_EMAIL` is `null` nothing is emailed and a warning is logged.
- **The email holds ids and facts only, from a fixed template**
  (`reportEmail` in `src/lib/reports.ts`, [0111](0111-deterministic-only-no-ai.md)):
  the report id, the message id, the reporter's role and first name (only if
  it passes `personName`, else "name withheld"), the reason, the time in
  studio time (and as UTC, to find the row), and the thread route
  `/owner/threads/<clientId>`. Never the message text, the address, a phone
  or an email address. The subject holds the report id only. The developer
  reads the message in the database.
- **Once per report, through the Notice ledger.** The send claims the key
  `report-email:<reportId>` with channel `email` ([0055](0055-idempotent-sends-via-notice.md)).
  A repeat report finds the stored row and asks again under the same key, so
  a failed email is retried (up to `MAX_ATTEMPTS`, as in
  [0075](0075-notify-channels-retries-and-partial-delivery.md)) and a sent
  one is never repeated. The key also goes to Resend as its
  `Idempotency-Key`. Keying by the report row, not the message and
  reporter, means a re-seed that recreates the rows never collides with an
  old key. It is not a `notify()` event: `notify()` sends to a user's
  devices and thread, and the developer is not a user.
- **A failed email never fails the report.** The route still answers
  `200 {ok:true}`; the failure is in the ledger (`lastError` is a short code)
  and the log. The push and the email are tried independently.
- **The demo account's report sends no email**, like every owner alert
  about it.
- **An email provider behind the seam** ([0056](0056-provider-seams-with-fakes.md)):
  `EmailProvider { send({to, subject, text, idempotencyKey?}) → {ok, error?} }`,
  which never throws. The real one is `src/lib/providers/resend.ts`: one
  JSON `POST` with `fetch` to Resend's `/emails` endpoint, `Bearer
  RESEND_API_KEY`, from `EMAIL_FROM`, a 10-second timeout; no SDK (one
  request doesn't justify one, and `fetch` is what tests mock). Without its
  variables it answers `not_configured` before any request. The fake puts
  the email in the dev outbox as kind `email`. `EMAIL_PROVIDER=fake|resend`
  is selected like push: fake by default outside production, Resend inside
  it, and a fake in production throws at startup. Lint keeps the real
  sender module, Resend's host and any `resend` package inside
  `src/lib/providers/**`.
- **The production build refuses without `RESEND_API_KEY` and
  `EMAIL_FROM`** (`scripts/vercel-build.mjs`, before the schema push), like
  the APNs key ([0112](0112-apns-host-per-token-payload-contract-and-build-check.md)).
  Without them every report email fails quietly into the ledger, and the one
  look at a report about Yoyo's own words by someone other than Yoyo is gone.
  That is what App Review checks for guideline 1.2, so a release that can't
  send it should not be promoted. The server itself never refuses to start
  over a missing variable.

## Consequences

- Positive: a report about Yoyo's words reaches someone other than Yoyo the
  moment it is made, in an inbox that is read, without anyone watching logs.
- Positive: the email can't leak what a report is about: no text, no
  address, no contact details, and a name only after `personName`.
- Negative: a new third party (Resend) and two production variables; the
  next release is refused until the owner has a Resend account, a sending
  address and both variables in Vercel Production.
- Negative: the developer has to open the database to read the reported
  message. That is deliberate.
- The `ContentReport` table, not the logs, stays the lasting record of
  reports (Vercel keeps logs only briefly; architecture §8.6). **Account
  deletion takes reports with it:** deleting a client's account wipes her
  thread, and every report on a message in it cascades away with the
  message, hers and Yoyo's alike; so does its reported message. After that
  the email (ids and facts only) is the one trace left that a report was
  made. Removal keeps the thread, and so its reports.
- Follow-ups: the owner sets up Resend before the next release (§8.5
  runbook). If a second kind of email is ever needed, it reuses
  `sendEmailOnce` (`src/lib/email.ts`) and the same provider.

## Alternatives considered

- **Yoyo only, plus a daily log check:** logs expire and a check is a habit,
  not a guarantee. Rejected by the owner.
- **An in-app list only the developer can open:** a new role, screen and
  auth path for one person who already has database access. Rejected by
  the owner.
- **The message text in the email:** convenient, but copies user content out
  of the database into a mailbox, and the text can hold an address or a
  number. Rejected.
- **Resend's Node SDK:** one more dependency for one request. Rejected.
- **Sending through `notify()`:** it is built around a user recipient (devices,
  thread, demo checks by client); the developer is an address, not a user.
  The ledger is the part that matters, and the email uses it directly.
- **Not checking the variables at build time:** a missing key would only
  show up as failed rows in the ledger. Rejected; see Decision.
