# 0097. Owner request decisions: admit only a PENDING requester, user row first; `decidedAt` marks Yoyo's decisions

- Status: Accepted; approve and decline notices are pushes, not texts, amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md); decisions from `CONFIRMING` too, no `not_ready`, amended by [0119](0119-early-request-decisions-withdraw-and-request-cap.md)
- Date: 2026-12-03
- Deciders: Server engineer (S7.4), orchestrator
- Related: [architecture §4](../architecture.md#owner-apiv1owner-all-requireowner), [architecture §5.4](../architecture.md#54-join-requests), [ux-design §4.6](../ux-design.md#46-owner-request-card), [0003](0003-secret-phrase-request-door.md), [0036](0036-owner-only-data-location-shape-scope.md), [0069](0069-identical-neutral-responses.md), [0070](0070-approved-requester-invited-by-first-confirmer.md), [0090](0090-invite-redeem-transaction-and-who-gets-the-text.md), [0095](0095-request-card-built-in-two-idempotent-steps.md)

## Context

[0003](0003-secret-phrase-request-door.md) says only Yoyo approves or
declines, from `WITH_OWNER`, and that `FILTERED` requests never reach her.
Three things it does not settle. An invite can admit a requester while their
request is open ([0090](0090-invite-redeem-transaction-and-who-gets-the-text.md)),
so an approve racing or following it must not re-admit them or move them in the
tree. The deadline cron turns a `FILTERED` request into `DECLINED`, after
which its status alone no longer tells it from Yoyo's own decline, yet her
Decided list (ux §4.6) must never show it. And a request still `CONFIRMING`
has no stored card, but Yoyo can open it read-only.

## Decision

- **Approve is one transaction, user row first.** It admits the requester with
  `updateMany … WHERE id = requesterId AND status = 'PENDING'` (`ACTIVE`,
  `depth = REQUEST_DEPTH`, `joinedVia = REQUEST`, `invitedById`, `admittedAt`),
  then moves the request with `updateMany … WHERE status = 'WITH_OWNER'` →
  `APPROVED`, `decidedAt`. If either touches no row, both roll back. The user
  row is written before the request row, the order an invite redeem uses, so
  the two wait on the user row instead of deadlocking; an approve that waited
  finds the requester no longer `PENDING` and changes nothing.
- **Refusals** (`decideRequest`, re-read after a lost race): missing → `404
  not_found`; `CONFIRMING` → `409 not_ready`; `APPROVED`/`DECLINED` → `409
  already_decided`; a requester who is no longer `PENDING` while the request
  is still `WITH_OWNER` → `409 requester_unavailable`. An invite that admitted
  them first has deleted the request (0090), so that case is `404`.
- **`invitedById`** is computed from the request's confirmations at approve
  time: the earliest `respondedAt` with `answer = YES` and a member still
  attached ([0070](0070-approved-requester-invited-by-first-confirmer.md)), not
  from the stored card's `confirmedBy` ([0095](0095-request-card-built-in-two-idempotent-steps.md)).
- **Decline** is one conditional update `WITH_OWNER → DECLINED`, `decidedAt`.
  The body is strict `{decision}`: no `block` option.
- **Texts after the commit**, through `notify`: `request_approved` under
  `request-approved:<id>`, `request_declined` under `request-declined:<id>`.
  Neither quotes the requester's name. The decline text goes only to a
  requester still `PENDING`: "not taking new clients" is false for a member.
- **`decidedAt` is set only by Yoyo's decision.** The cron's `FILTERED →
  DECLINED` must leave it null (S11.2). Yoyo sees a request only while it is
  `CONFIRMING` or `WITH_OWNER`, or once `APPROVED`/`DECLINED` with `decidedAt`
  set (`OWNER_VISIBLE`); anything else is `404` from the detail and decision
  routes and absent from every list. The Decided list is her decisions with
  `decidedAt` in the last 30 days, latest first.
- **Card facts:** the stored `facts` when the card was built; otherwise (still
  `CONFIRMING`, or a build not yet finished) computed live by the same
  `computeFacts`. `warningsCount` = `facts.warnings.length +
  facts.similarNames.length`. The detail's `facts` is built field by field, so
  the stored `summarySource` is not echoed; `summaryIsAi` is
  `summary !== null && facts.summarySource === 'ai'`.

## Consequences

- Positive: no approve can admit someone twice or rewrite a member's place in
  the tree; a double tap or two devices give one decision and one text; a
  filtered request stays invisible after the cron declines it, with no schema
  change.
- Negative: S11.2 must not set `decidedAt` when it declines a `FILTERED`
  request; if it ever did, those requests would appear in Decided. The
  `OWNER_VISIBLE` unit test and the Postgres test pin the rule on this side.
- Negative: a requester's decline text is skipped if they stopped being
  `PENDING` between the request and the decision; nothing else tells them.
- Follow-ups: S11.2 (cron) declines `FILTERED` with `decidedAt` null and texts
  under the same `request-declined:<id>` key.

## Alternatives considered

- **Request row first, then user:** an approve and an invite redeem would each
  hold one row the other needs; Postgres would abort one as a deadlock.
- **A `filtered` column, or `decidedBy`, on `JoinRequest`:** a schema change
  for what `decidedAt` already says.
- **Tell a filtered-then-declined request apart by `phraseOk`:** a blocked
  identity or a rate-limited IP is filtered with the right phrase.
- **Answer `already_decided` for a non-PENDING requester:** nobody decided the
  request; Yoyo would be told something false.
- **`invitedById` from the stored card's `confirmedBy`:** the card can miss an
  answer that committed as it was built (0095).
