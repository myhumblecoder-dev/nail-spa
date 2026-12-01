# 0019. One `/api/v1` JSON contract, backward compatible with the live iOS build

- Status: Accepted
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [architecture §4](../architecture.md#4-api-surface), [AGENTS.md](../../AGENTS.md#production-is-one-push-away), [0015](0015-nextjs-api-routes-on-vercel-pro.md)

## Context

The server deploys the moment `main` moves; an iOS build takes days to pass
review and lingers on phones. Roughly learned that "Invalid request" errors help
nobody.

## Decision

- Every write validates its body with `zod`. Errors are
  `{ error: <code>, message?: <user-facing text> }`; clients branch on `error`
  and show `message`.
- **Never remove or rename a response field, or tighten a request schema, that a
  shipped build reads** (`ios/NailSpa/Models/APIModels.swift` on `main`). Remove
  a field only after no live build uses it.
- Codes in request bodies, not URLs, where they are secrets (`invites/preview` is POST).

## Consequences

- Positive: old apps keep working through every server deploy.
- Negative: dead fields linger until old builds age out.

## Alternatives considered

- **Version bump (`/api/v2`) per change:** heavy for one app and one site.
- **Forced app update:** poor experience and still needs a compatible window.
