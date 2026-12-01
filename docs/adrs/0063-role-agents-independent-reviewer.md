# 0063. Role agents do the work; an independent reviewer gates merges to develop

- Status: Accepted
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [AGENTS.md "The team" and "Who may merge"](../../AGENTS.md#who-may-merge), `.claude/agents/`, [0061](0061-branch-flow-no-branch-protection.md)

## Context

The work is planned as GitHub Issues and done by agents. An author reviewing
its own change tends to confirm its own account of it.

## Decision

- An orchestrator breaks goals into issues and runs `ios-engineer` and
  `server-engineer` agents (one issue → one PR into `develop`) in separate
  worktrees, at most two or three at a time.
- Each PR goes to `reviewer`, which is read-only and given the diff and the issue,
  **not** the author's explanation, and ends with a `VERDICT:` line.
- An agent may merge into `develop` only when CI is green for the head commit
  and the independent review passed. The owner approves the plan and every
  `develop → main` release.

## Consequences

- Positive: parallel work with a real second check.
- Negative: review latency; reviewer quality bounds safety.

## Alternatives considered

- **Self-review:** anchored on the author's story.
- **Owner reviews every PR:** too slow for the owner.
