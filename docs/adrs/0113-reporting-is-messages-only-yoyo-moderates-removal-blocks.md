# 0113. Reporting covers messages only; Yoyo moderates within 24 hours, and removal is the block

- Status: Accepted; a client's report is also emailed to the developer, extended by [0114](0114-client-reports-emailed-to-the-developer.md); a client's report no longer pushes Yoyo, and the demo account's is emailed, amended by [0115](0115-reports-email-only-demo-reports-emailed-demo-accounts-removable-by-script.md)
- Date: 2026-12-05
- Deciders: Owner (BotGuild AI LLC; said yes to a Report action on 2026-12-04, for App Store guideline 1.2), orchestrator
- Related: [architecture §8.6](../architecture.md#86-moderation-reporting-messages-app-store-guideline-12), [§4](../architecture.md#4-api-surface), [§5.5](../architecture.md#55-removal-and-the-block-list), [§9](../architecture.md#9-notifications), [0012](0012-one-message-thread-per-client-polling.md), [0017](0017-db-push-guarded-to-production-additive-only.md), [0037](0037-no-enumeration.md), [0055](0055-idempotent-sends-via-notice.md), [0093](0093-messages-api-reply-text-and-read-state.md), [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md), [0111](0111-deterministic-only-no-ai.md)

## Context

App Store guideline 1.2 asks an app with user-generated content for a way to
report objectionable content, a way to block abusive users, and timely
action on reports. In Nail Spa the only text one person writes for another to
read is a message in a client's thread with Yoyo. The request card and the
evening briefing used to be model-written; since
[0111](0111-deterministic-only-no-ai.md) they are fixed templates over facts
computed in code, so they hold nothing generated to report. Roughly's lesson
was that a report filed where nobody looks is a formality: it has to reach a
person who can act.

## Decision

- **Only messages can be reported**, through one route for both sides:
  `POST /api/v1/reports {messageId, reason?}`, guarded by `requireMember`. It
  returns nothing but `{ok: true}`, so no owner-only data can reach a client
  through it, and one route means one iOS call.
- **Who may report what follows who can see what.** A client may report
  Yoyo's messages in her own thread. Yoyo may report any client's message.
  Nobody reports their own message or a system line. Every refused case
  (missing, in another thread, your own, a system line) is one identical
  `404 {error: "not_found"}` ([0037](0037-no-enumeration.md)).
- **A `ContentReport` row** (additive, [0017](0017-db-push-guarded-to-production-additive-only.md)):
  `reporterId`, `messageId`, `reason`, `createdAt` (from the clock),
  unique on `(reporterId, messageId)`. A repeat answers `200` and adds
  nothing. It holds ids only and cascades with its message, so an account
  deletion's wipe of the thread takes its reports too.
- **`reason` is a fixed list**, `offensive`, `harassment`, `spam`, `other`, or
  absent. Not free text: nothing a reporter types is stored or shown, so a
  report can't itself carry abuse, a number or a link, and Report stays one
  tap. Adding a value later is additive.
- **Yoyo is the moderator, and acts within 24 hours.** A client's report
  pushes her at once through `notify()` (`owner_message_reported`, key
  `message-report:<messageId>:<reporterId>`, route
  `/owner/threads/<clientId>`). The push has fixed words and never the
  message; the reporter's first name passes `personName`, else "A client".
  A repeat re-asks `notify()` under the same key, which retries a failed push
  and skips a sent one.
- **Yoyo's own report is a record and nothing more.** We do not hide the
  message from her view. She is the moderator; the action open to her is
  removal, and hiding the evidence from the one person who decides would
  make that decision harder. Hiding would also change the inbox preview,
  unread counts and paging for a feature she rarely needs.
- **Removal is the block.** `POST owner/clients/[id]/remove` ends the
  person's sessions, cancels their visits and blocks their Apple `sub` and
  email ([0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md)). A client
  who wants no more contact with the studio deletes their account.
- **Every new report is logged** with ids and the reporter's role only, so
  the LLC sees it in the logs without querying the table. That is also where
  a report about Yoyo's own words is seen by someone other than Yoyo.
- **Rate limit** `reports:user:<id>`, 20 a day, counted before the lookup so
  a `429 too_many_reports` says nothing about any message.
- **The App Review demo account** can report like anyone. As with every owner
  alert about it, its report does not push Yoyo; it is recorded and logged.

## Consequences

- Positive: guideline 1.2's three asks map to things that exist: Report on a
  message, removal as the block, and a push to the moderator the moment a
  client reports.
- Positive: no new owner screen. The push opens the thread, where the
  reported message is.
- Negative: Yoyo's screens don't mark which messages were reported; she
  learns of a report from the push. Adding a `reported` flag to her message
  DTO later is additive.
- Negative: a client's report is about Yoyo's own words, and Yoyo is the one
  pushed. The log line is the independent trail; the LLC reading it is a
  process, not code.
- Follow-ups: the iOS context-menu Report (a later PR) calls the route; the
  review notes and age rating (Messaging and Chat = Yes) mention it.

## Alternatives considered

- **Reporting the request card or briefing:** fixed templates since 0111, so
  nothing generated to report. Rejected.
- **Free-text reason, capped and sanitised:** the report itself becomes user
  content Yoyo must read, and needs its own rules. A fixed list says enough.
  Rejected.
- **A separate owner route** (`owner/reports`): a second iOS call for the
  same action, and the shared route returns nothing owner-only. Rejected.
- **Hiding a message Yoyo reports from her view:** hides evidence from the
  moderator and touches the inbox, unread and paging rules. Rejected.
- **Auto-removing a client after a report:** the owner decides admission and
  removal, never a rule on one report. Rejected.
