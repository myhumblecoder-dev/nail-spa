# 0052. Claude via the SDK, with a monthly cost ceiling and a `RATES` table

- Status: Superseded by [0111](0111-deterministic-only-no-ai.md)
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [architecture §7](../architecture.md#7-ai-claude), [PRD §9](../PRD.md#9-ai-assistant-claude), [0004](0004-ai-informs-never-decides.md), [0053](0053-facts-in-code-model-narrates.md)

## Context

The AI uses are short and structured. Spend must be capped. Roughly's lesson:
`LLM_MODEL` is used twice (sent to the API and looked up to price spend), and a
model missing from the price table under-counted spend.

## Decision

- `src/lib/ai.ts` wraps `@anthropic-ai/sdk` (typed errors, retries); model from
  `LLM_MODEL` (default `claude-haiku-5-5`). Every call writes `AiUsage`
  (purpose, model, tokens), priced at read time by the row's model.
- Studio-wide ceiling `AI_MONTHLY_CEILING_USD` (default $5), per **calendar
  month in studio time** (from 00:00 on the 1st, studio-local; not a rolling 30
  days). Over it, every use falls back to its template; nothing user-facing breaks.
- A model missing from `RATES` is priced at the **dearest** fallback rate and
  warns once. **Adding a model means adding it to `RATES` in the same change**;
  a test asserts the default is present.
- `LLM_MODEL` is never marked Sensitive in Vercel (it becomes unreadable).

## Consequences

- Positive: bounded cost; history priced correctly when the model changes.
- Negative: rates need updating by hand.
- Negative: a burst late in the month and early the next can spend up to two
  ceilings within a few days; acceptable at cents per month.

## Alternatives considered

- **Raw `fetch` (Roughly):** no typed errors or retries.
- **No ceiling:** unbounded spend on a bug or abuse.
- **Rolling 30 days:** harder to explain and to show as "this month" on the
  owner's usage screen.
