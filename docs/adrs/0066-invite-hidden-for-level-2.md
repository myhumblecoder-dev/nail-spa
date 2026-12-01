# 0066. The Invite entry point is hidden, not disabled, for level-2 clients

- Status: Accepted
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [ux-design §3.3](../ux-design.md#33-client-mode--ios-tabview), [0002](0002-invite-only-trust-tree-depth-2.md)

## Context

Level-2 clients cannot invite. A disabled tab invites the question "why can't I?"
and reveals the level structure that clients otherwise never see.

## Decision

- The Invite tab (iOS) and `/invite` (web) appear only when `me.canInvite` is
  true; for others the tab is absent and the route 404s.
- The server enforces it regardless (`POST /invites` requires `depth < 2`).
- Clients see nothing about levels; only Yoyo sees "Friend" / "Friend of Kara".

## Consequences

- Positive: no dead ends, no awkward explanations.
- Negative: level-2 clients may not realise inviting exists at all (intended).

## Alternatives considered

- **Disabled tab with explanation:** exposes the trust structure.
