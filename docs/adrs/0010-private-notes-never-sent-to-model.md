# 0010. The owner's private notes are never sent to the model

- Status: Superseded by [0111](0111-deterministic-only-no-ai.md)
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [PRD §4.5](../PRD.md#45-private-notes), [architecture §7](../architecture.md#7-ai-claude), [0004](0004-ai-informs-never-decides.md), [0053](0053-facts-in-code-model-narrates.md)

## Context

Yoyo's notes on clients may hold health, allergy or personal remarks. The
evening briefing is for her alone and the notes are its most useful part.
An earlier architecture draft let the briefing model summarise notes (with a
privacy-policy disclosure). The owner has decided the stricter path.

## Decision

- `ClientNote` bodies are **never** included in any model input: not for the
  briefing, the request card, name matching or wording.
- The evening briefing is assembled in code: the model may narrate the computed
  facts (client first name, time, service), and **the notes are appended
  verbatim** by code, outside the model's output.
- Model inputs never include phone, email, address or notes (data minimisation).

## Consequences

- Positive: no third-party processing of the most sensitive data; the privacy
  policy need not mention notes going to an AI processor.
- Negative: the briefing cannot "summarise" long notes.
- Follow-ups: a test asserts the briefing prompt contains no note text.

## Alternatives considered

- **Model summarises notes with disclosure:** architecture's earlier plan;
  rejected by the owner for privacy.
- **No model for the briefing at all:** acceptable fallback, but the narration
  of facts is harmless and useful.
