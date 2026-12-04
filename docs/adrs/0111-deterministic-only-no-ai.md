# 0111. Deterministic only: no AI or model anywhere; the request card and briefing are templates

- Status: Accepted
- Date: 2026-12-04
- Deciders: Owner (BotGuild AI LLC; "Remove AI" and "The app should be purely deterministic", 2026-12-04), orchestrator
- Supersedes: [0004](0004-ai-informs-never-decides.md), [0010](0010-private-notes-never-sent-to-model.md), [0052](0052-claude-with-cost-ceiling-and-rates-table.md), [0053](0053-facts-in-code-model-narrates.md), in full.
- Amends: [0056](0056-provider-seams-with-fakes.md) (no AI seam), [0095](0095-request-card-built-in-two-idempotent-steps.md) (the model, its `{summary}` schema, the minimisation backstop, pricing and `summarySource`; the two repeatable steps and the sweep stand), [0102](0102-evening-briefing-facts-notes-and-rebuild.md) (the narration is the template; `source` is always `template`). The rest of each stands.
- Related: [PRD §9](../PRD.md#9-deterministic-no-ai), [architecture §7](../architecture.md#7-ai-claude), [ux-design §6.4](../ux-design.md#64-summaries--the-request-card-and-the-evening-briefing), [0017](0017-db-push-guarded-to-production-additive-only.md), [0019](0019-api-v1-contract-compatible-with-live-ios.md), [0044](0044-clock-is-only-source-of-now.md), [0048](0048-name-matching-code-first.md), [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md)

## Context

Two texts used a model (Claude, through `@anthropic-ai/sdk`): the summary on
Yoyo's request card and the narration of her evening briefing, each over facts
already computed in code (0053), with a template whenever the model was not
used. To write the card, the server sent Anthropic the requester's name, the
named members' names, their vouch notes and any similar-name warnings.

App Review rejected Roughly, our sibling app, under guidelines 5.1.1(i) and
5.1.2(i) for sending user data to a third-party AI without in-app consent.
The facts were already in code and the template already said them, so the
model added wording, a paid service, a spend ceiling, a price table, an
`AiUsage` ledger and their rules. The owner decided on 2026-12-04 to remove AI,
and stated a standing principle: the app should be purely deterministic.

## Decision

- **No AI or model anywhere, and no probabilistic logic.** The same inputs
  always produce the same outputs and the same wording. Nothing is sent to an
  AI provider. There is no model SDK, API key, model setting, spend ceiling,
  price table or usage ledger.
- **One exception: randomness for security.** Invite codes, session tokens
  and ids are random. That randomness never changes what a user sees beyond
  the code or id itself.
- **Rule-based matching stays.** Fuzzy name matching by edit distance
  ([0048](0048-name-matching-code-first.md)) and the similar-name check are
  deterministic: the same names give the same result.
- **The request card summary is a template** (`requestCard.templateSummary`)
  over the stored facts: who confirmed and who said no (each with her note),
  who didn't answer by the deadline, names that matched no client, and names
  similar to someone removed or blocked. Similar names are sorted, so the
  order of a database read never changes the words. The wording is in
  [ux-design §6.4](../ux-design.md#64-summaries--the-request-card-and-the-evening-briefing).
- **The evening briefing is a template** (`briefing.briefingSummary`, its
  `factLines` joined) over the same facts as before (0102): the day's visits by
  start time and the counts. Yoyo's notes are appended verbatim after it, as
  before; they were never in a model input and are never in a summary.
- **Old rows still render, without the model's words.** A card stored before
  this ADR may carry `facts.summarySource = "ai"` and model text in
  `summary`; the owner API renders `summary` from the stored facts instead and
  ignores `summarySource`. A past `Briefing` row with `source = "ai"` is shown
  from its stored fact lines; a current one is rebuilt.
- **API compatible.** `summaryIsAi` stays and is always `false`; the briefing
  keeps `source` (always `template`) and `narration` (the template text). The
  iOS "Summary (written by AI)" label goes in a later iOS change.
  `GET owner/ai-usage` is removed: no build calls it.
- **Schema unchanged.** `AiUsage` and the `Briefing.source` / `narration`
  columns stay, unused or repurposed, because schema changes are additive only
  ([0017](0017-db-push-guarded-to-production-additive-only.md)).
- **Removed:** `src/lib/ai.ts` (narration, `minimised()`, `RATES`, the
  ceiling), the Anthropic provider and its fake, `LLM_PROVIDER`,
  `ANTHROPIC_API_KEY`, `LLM_MODEL`, `AI_MONTHLY_CEILING_USD`, the
  `@anthropic-ai/sdk` dependency and its lint entry, and the privacy page's
  AI section. `src/lib/noModel.test.ts` fails if a model SDK, a narration call
  or an `AiUsage` write comes back.

## Consequences

- Positive: no user data goes to a third-party AI, so App Review's 5.1.1(i) /
  5.1.2(i) consent requirement does not arise; no paid service, key, ceiling
  or price table to keep; the card and briefing read the same every time and
  their exact text is pinned by tests.
- Positive: [0044](0044-clock-is-only-source-of-now.md)'s "now from the clock
  only" and this ADR together make every user-visible text a function of the
  database and the clock.
- Negative: the summaries are plainer than prose and cannot vary their
  phrasing; any new wording is a code change with a test.
- Negative: old cards' model text and `AiUsage` rows stay in the database,
  unread, until the owner approves a cleanup.
- Follow-ups: the iOS card label (later iOS PR); dropping `AiUsage` would need
  the owner's OK. Any future feature that wants a model or randomness that
  users see needs a new ADR superseding this one.

## Alternatives considered

- **Minimise and still send** (only first names and counts to the model):
  still user data to a third party, so still the consent requirement, and the
  template already says the same facts. Rejected.
- **A consent screen before using AI:** another onboarding step and copy for
  App Review to judge, for wording the owner doesn't need. Rejected.
- **Keep the model for the briefing only** (it never saw notes): still a
  third party, a key and a ceiling, and against the owner's "purely
  deterministic". Rejected.
