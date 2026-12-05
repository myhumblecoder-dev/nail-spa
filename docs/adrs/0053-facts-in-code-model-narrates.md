# 0053. Facts are computed in code; the model only narrates them

- Status: Superseded by [0111](0111-deterministic-only-no-ai.md)
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [architecture §7](../architecture.md#7-ai-claude), [architecture §5.4](../architecture.md#54-join-requests), [0004](0004-ai-informs-never-decides.md), [0010](0010-private-notes-never-sent-to-model.md)

## Context

Models miscount, invent and can be steered by text in names or notes. Yoyo
decides from the request card, so it must be accurate.

## Decision

- Code computes every fact and number (who confirmed, who said no, block-list
  and similar-name hits, tomorrow's client and time) and stores them
  (`JoinRequest.facts`). The model writes prose over those facts and may not add any.
- Where the model makes a choice, output is structured and validated with `zod`;
  anything off-schema is discarded.
- The UI always shows the facts themselves, with the AI text labelled as a summary.
- Every AI feature has a template rendering the same facts.

## Consequences

- Positive: the decision UI is correct even if the prose is bad or missing.
- Negative: prompts and templates to keep in step.

## Alternatives considered

- **Send raw records and let the model summarise:** unverifiable and leaks data.
