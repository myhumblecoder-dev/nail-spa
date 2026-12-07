# 0004. AI informs, never decides

- Status: Superseded by [0111](0111-deterministic-only-no-ai.md)
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [PRD §9](../PRD.md#9-ai-assistant-claude), [architecture §7](../architecture.md#7-ai-claude), [0010](0010-private-notes-never-sent-to-model.md), [0052](0052-claude-with-cost-ceiling-and-rates-table.md), [0053](0053-facts-in-code-model-narrates.md)

## Context

Admission, removal and booking decisions affect real people's access to
someone's home. A model can be wrong, can be prompt-injected through a name or
note field, and cannot be held accountable. Yoyo wants help with legwork, not
a gatekeeper.

## Decision

Claude may only:

- write the request-card summary over facts computed in code;
- narrate the evening briefing's computed schedule facts (Yoyo's notes are
  appended verbatim by code and never sent; [0010](0010-private-notes-never-sent-to-model.md)).

Rule refusals shown to clients use the fixed copy in `docs/ux-design.md`, never
model text ([0069](0069-identical-neutral-responses.md)).

It may never admit, decline, remove or book anything, never write to the
database except through the calling code, and never talk to a client. Every
AI output is labelled as a summary in the UI, and every feature has a template
fallback so nothing depends on the model being available.

## Consequences

- Positive: a model failure or bad output cannot let anyone in or keep anyone out.
- Negative: no "smart" automation such as auto-approving obvious requests.
- Follow-ups: any new AI use needs a new ADR. Name matching is deterministic
  code with no model step ([0048](0048-name-matching-code-first.md)).

## Alternatives considered

- **AI auto-approves confident requests:** saves Yoyo a tap, costs her control
  and creates an injection target.
- **Clients chat with an AI assistant:** a non-goal ([0001](0001-keep-it-simple-v1-non-goals.md));
  client messages go to Yoyo.
- **No AI at all:** viable, but the request card and briefing are the legwork
  Yoyo asked to be spared.
