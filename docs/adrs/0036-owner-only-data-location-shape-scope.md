# 0036. Owner-only data is enforced by route location, DTO shape and query scope

- Status: Accepted; the address window route is the one client route that returns the address, amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md)
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [architecture §3](../architecture.md#3-authorization), [PRD §10](../PRD.md#10-privacy-and-safety), [0068](0068-address-never-shown-in-app.md)

## Context

Notes, the invite tree, request cards, other people's phones, the phrase and the
address must never reach a client. One missed check leaks them.

## Decision

Three independent layers, each tested:

1. **Location:** owner routes live only under `src/app/api/v1/owner/**` and every
   handler calls `requireOwner`; a test walks the directory.
2. **Shape:** client routes return DTOs from `src/lib/dto.ts` built with explicit
   Prisma `select`s, never raw rows; a test asserts owner fields are absent.
3. **Scope:** client queries filter by the caller's id and the resource id
   (`updateMany`/`deleteMany`), so "not yours" answers 404, the same as "not there".

Access is decided only by `requireSignedIn`, `requireMember` and `requireOwner`.

## Consequences

- Positive: a leak needs three mistakes, and tests catch each.
- Negative: some boilerplate (DTO builders, scoped queries).

## Alternatives considered

- **Role checks inside shared routes:** one forgotten `if` leaks data.
- **Row-level security in Postgres:** strong, but heavy with Prisma and `db push`.
