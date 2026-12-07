# 0000. Record architecture decisions

- Status: Accepted
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [README](README.md), [template](template.md), [AGENTS.md "Decisions"](../../AGENTS.md#decisions), [architecture.md](../architecture.md)

## Context

Nail Spa is built mostly by role agents working one issue at a time, each
starting with no memory of why the code looks the way it does. `docs/architecture.md`
explains the current design, but it is edited in place, so the reasoning behind
a decision (and the options we already rejected) is lost when the text changes.
We want a durable, one-decision-per-file record that an agent or the owner can
cite in a PR.

## Decision

We record every design and architecture decision as an Architecture Decision
Record in `docs/adrs/`, using [template.md](template.md) (MADR-lite).

- **File name:** `NNNN-kebab-title.md`, numbered in order, never reused.
- **When to write one:** any change that makes, changes or reverses a decision
  about product rules, platform, data model, security, integrations, process or
  UX structure: a choice someone could reasonably have made differently. Bug
  fixes and work that follows an existing ADR do not need one.
- **Same PR:** the ADR lands in the PR that implements (or reverses) the
  decision, and is added to the [index](README.md). The reviewer checks for it.
- **Immutable:** once Accepted, an ADR's text is not edited. To change a
  decision, write a new ADR that supersedes it, and change only the old one's
  `Status` line to `Superseded by NNNN`. Typo fixes and broken links are the
  only other allowed edits.
- **Short and linked:** 20–60 lines. The ADR says what and why; the PRD or
  architecture section it links to holds the detail.

## Consequences

- Positive: the "why" survives rewrites of architecture.md; reviewers have a
  checklist of settled questions; reversing a decision is explicit.
- Negative: one more file per decision, and the index must be kept in step.
- Follow-ups: when an ADR and architecture.md disagree, the newer ADR wins and
  architecture.md is fixed in the same PR.

## Alternatives considered

- **Only architecture.md:** already exists, but edits erase the reasoning and
  the rejected options.
- **Decisions in PR descriptions:** not discoverable from the repo, and agents
  never read old PRs.
- **Full MADR with every field:** more ceremony than a one-chair studio app needs.
