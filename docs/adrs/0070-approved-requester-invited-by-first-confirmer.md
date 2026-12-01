# 0070. An approved requester's `invitedBy` is the first member who confirmed

- Status: Accepted
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [architecture §5.1](../architecture.md#51-membership), [ux-design §4.6](../ux-design.md#46-owner-request-card), [ux-design §8](../ux-design.md#8-decisions-made-here-engineersowner-should-know), [0002](0002-invite-only-trust-tree-depth-2.md), [0003](0003-secret-phrase-request-door.md)

## Context

The invite tree ([0002](0002-invite-only-trust-tree-depth-2.md)) shows Yoyo
who brought whom. A requester admitted through the phrase door
([0003](0003-secret-phrase-request-door.md)) was not invited by anyone, so an
earlier architecture draft left `invitedById = null` and kept the vouchers only
on the `JoinRequest`. That leaves orphans in the tree and hides, on the client
screen, which friend actually stood behind them.

## Decision

- When Yoyo approves a request, the new member gets `depth = 2`,
  `joinedVia = REQUEST`, and `invitedById` = **the first member who confirmed
  YES** (earliest `JoinConfirmation.respondedAt` with `answer = YES`).
- If Yoyo approves with no YES at all, `invitedById` stays `null`.
- The owner UI labels them "via request (confirmed by Kara Lee)" (or "via
  request" when null), never as an ordinary invite. Clients never see it.
- Approved requesters still cannot invite (depth 2), whoever confirmed them.

## Consequences

- Positive: no orphans in the tree; Yoyo sees at a glance who vouched; removal
  rules ([0002](0002-invite-only-trust-tree-depth-2.md)) apply unchanged.
- Negative: "invited by" no longer always means "sent the invite"; `joinedVia`
  must be read alongside it.
- Follow-ups: the approve transaction and its test pick the earliest YES.

## Alternatives considered

- **`invitedById = null`, vouchers only on the request:** orphans in the tree.
- **The member named first:** may have said no or not answered.
- **The owner:** would wrongly place them at depth 1 in the tree's shape.
