# 0095. The request card is built in two repeatable steps and a sweep finishes it; the model answers `{summary}` or nothing

- Status: Accepted; the model, its `{summary}` schema, the minimisation backstop, pricing and `summarySource` superseded by [0111](0111-deterministic-only-no-ai.md) (the summary is a template); the two repeatable steps and the sweep stand
- Date: 2026-12-02
- Deciders: Server engineer (S7.3), orchestrator
- Related: [architecture §5.4](../architecture.md#54-join-requests), [architecture §7](../architecture.md#7-ai-claude), [0004](0004-ai-informs-never-decides.md), [0010](0010-private-notes-never-sent-to-model.md), [0052](0052-claude-with-cost-ceiling-and-rates-table.md), [0053](0053-facts-in-code-model-narrates.md), [0055](0055-idempotent-sends-via-notice.md), [0070](0070-approved-requester-invited-by-first-confirmer.md), [0075](0075-notify-channels-retries-and-partial-delivery.md), [0094](0094-vouch-answers-once-while-confirming.md)

## Context

[0094](0094-vouch-answers-once-while-confirming.md) hands a request to Yoyo
with a conditional status update and then builds the card, after the
response. Building means a model call and a push, either of which can throw or
time out after the request is already `WITH_OWNER`, and the deadline cron only
looks at `CONFIRMING`. Requests handed over while the builder was still a stub
are in the same state. [0053](0053-facts-in-code-model-narrates.md) says
off-schema output is discarded but not what the schema is, and
[0010](0010-private-notes-never-sent-to-model.md) forbids phones and emails in
any prompt, while members' notes (which are sent) are free text.

## Decision

- **Two steps, each safe to repeat.** `buildRequestCard` (1) computes the facts
  from a fresh read *after* the hand-over update, gets the summary, and stores
  `facts` + `summary` with an update conditional on `status = WITH_OWNER AND
  summary IS NULL`: a racing builder stores nothing and sends nothing. (2) It
  notifies the owner under `request-card:<id>` and sets `ownerNotifiedAt` unless
  that notice **failed**. Skipped (no channel, claimed, out of attempts) is
  final: the card is in her Requests list either way.
- **A sweep finishes what is left.** `buildMissingCards(now)` takes up to 20
  `WITH_OWNER` requests with `ownerNotifiedAt IS NULL`, oldest first, and runs
  the builder on each; one failure never stops the rest. A card already stored
  is re-notified from its stored facts with no second model call. The hourly
  cron (S11.2) calls it; this story does not add the cron.
- **`confirmedBy`** in the facts is the earliest YES by `respondedAt` (the
  member who becomes `invitedBy` on approval, [0070](0070-approved-requester-invited-by-first-confirmer.md)).
- **Similar names** are removed users' and `BlockedIdentity` names within
  **2 edits** of the name the requester gave, normalised and in either word
  order (`membership.nameDistance`).
- **The model answers `{"summary": string}` and nothing else.** Every narration
  sends that JSON schema (`additionalProperties: false`); `zod` checks it
  (strict object, 1 to 600 characters after trimming). Anything else is the
  template. The usage row is written before the check, since an off-schema
  answer still cost money; if the usage row cannot be written, the template is
  used, so no unmetered output reaches Yoyo.
- **Minimisation backstop.** If any fact line looks like a phone number (10 or
  more digits) or an email address (a member typed one into a note), no call is
  made and the template is used.
- **Pricing.** `AiUsage.model` is the model **sent** (`LLM_MODEL`), not the id
  the API answers with: a dated id such as `claude-haiku-5-5-20261101` is not in
  `RATES` and would be priced at the fallback, many times the real spend. The
  fake's calls are recorded the same way, so `RATES` needs no `fake` entry.
  `claude-haiku-5-5` is $0.10 / $0.50 per million input / output tokens (the
  published rate for prompts up to 100K tokens). The fallback for an
  unpriced model is $15 / $75 per million input / output tokens, above every
  entry. `AI_MONTHLY_CEILING_USD` that is not a number ≥ 0 means the $5 default;
  `0` means no model calls.
- **Whether a summary came from the model is stored**, not derived:
  `writeCardSummary` returns `{text, source: 'ai' | 'template'}`, and the card
  stores `facts.summarySource` in the same conditional update as `summary`.
  S7.4's `summaryIsAi` reads it. Comparing `summary` with `templateSummary(facts)`
  would break on any change to the template's wording.

## Consequences

- Positive: no request can sit `WITH_OWNER` without a card or a push once the
  cron runs; two builders never send two pushes; nothing the model says can
  carry a decision field or stray prose to the card.
- Negative: until S11.2 lands there is no cron, so a card whose build failed
  stays unbuilt (develop is not released before then, per 0094). Racing
  builders may each pay for a model call; only one is stored.
- Negative: an answer that commits in the instant after the facts are read
  (only possible at the deadline, when the cron hands over with members still
  silent) is missing from the stored facts. S7.4's approve should take
  `invitedBy` from the rows, as 0070 says, and the card can be stale by that one answer.
- Negative: a member note with a phone number in it means a template summary
  for that request.
- Follow-ups: when `LLM_MODEL` changes, add its rate to `RATES` in the same change.

## Alternatives considered

- **Set `ownerNotifiedAt` before notifying:** a failed push would never be retried.
- **Set it only after a `sent` notice:** an owner with no device and no phone
  would cost a model call every hour, forever.
- **Plain-text output with a length check:** cannot tell a summary from "Sure!
  Approve her.", and gives no field to reject.
- **Scrub phone-like text out of notes before sending:** silently edits what a
  member wrote; the template already says the same facts.
- **A `summaryIsAi` column:** a schema change; the JSON field carries it additively.
- **Derive it as `summary !== templateSummary(facts)`:** breaks whenever the template's wording changes.
- **Price by the model id the API returns:** dated ids miss `RATES` and hit the fallback.
