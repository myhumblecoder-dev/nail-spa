# 0002. Invite-only membership as a trust tree capped at depth 2

- Status: Accepted
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [PRD §4.1](../PRD.md#41-invite-tree), [architecture §5.1](../architecture.md#51-membership), [0003](0003-secret-phrase-request-door.md), [0009](0009-invites-bound-to-mobile-number-no-email.md), [0066](0066-invite-hidden-for-level-2.md)

## Context

Yoyo works from her home. Nobody should be able to book unless someone she
trusts vouches for them, and trust weakens with each hop. Open invite chains
(Gmail, Clubhouse) leaked and were resold.

## Decision

- Owner is depth 0. Her invitees are depth 1. Depth-1 members' invitees are
  depth 2. **Only members with `depth < 2` (and `status = ACTIVE`) may invite;
  maximum depth is 2.** Approved join requests also enter at depth 2.
- Every member's `invitedById` is recorded permanently and is owner-only.
- Removing a member affects neither their inviter nor their invitees.
- No invite quota in v1 (a rate limit only; see [0038](0038-rate-limits-in-postgres.md)).
- `src/lib/membership.ts` (`canInvite`, `inviteeDepth`, `MAX_DEPTH`) is the only
  writer of `depth`; Prisma under `db push` cannot express a CHECK constraint,
  so tests cover the bound.

## Consequences

- Positive: every client is at most two vouches from Yoyo; the tree shows her
  who brought whom.
- Negative: friends of level-2 clients cannot get in except through the
  request door and Yoyo's approval.
- Follow-ups: if Yoyo wants a quota, add a setting and a new ADR.

## Alternatives considered

- **Unlimited depth:** trust dilutes; one bad invite cascades.
- **Depth 1 only (Yoyo invites everyone):** puts all the legwork back on Yoyo.
- **Database CHECK constraint:** not expressible with `prisma db push`.
