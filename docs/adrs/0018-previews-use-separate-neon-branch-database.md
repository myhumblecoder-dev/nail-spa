# 0018. Preview deployments use a separate Neon branch database

- Status: Accepted
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [PRD §10](../PRD.md#10-privacy-and-safety), [architecture Environments](../architecture.md#environments), [0017](0017-db-push-guarded-to-production-additive-only.md)

## Context

Every PR gets a Vercel preview. If previews shared production's `DATABASE_URL`,
an unreviewed branch could read or corrupt real client data (a Roughly lesson).
The Neon Marketplace integration can attach one URL to every environment by default.

## Decision

- Production's `DATABASE_URL` is scoped to Vercel's *Production* environment
  only; a Neon **dev branch** URL is scoped to *Preview*.
- Previews never push the schema.
- Nobody changes that scoping; check both scopes after installing the integration.

## Consequences

- Positive: previews cannot touch real data.
- Negative: the dev branch's schema may lag; previews of schema changes need it
  pushed by hand (with the owner's OK).

## Alternatives considered

- **Shared database:** unacceptable risk.
- **No previews:** loses a useful review tool.
