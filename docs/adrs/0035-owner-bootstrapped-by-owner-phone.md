# 0035. The owner is bootstrapped by verifying `OWNER_PHONE`

- Status: Superseded by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md)
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [architecture §2.5](../architecture.md#25-admission-state-machine)

## Context

Someone has to become the owner on a fresh production database, without a
manual SQL step or an admin console.

## Decision

The first user to verify the phone number in `OWNER_PHONE` (E.164), while no
`OWNER` exists, becomes `OWNER`, `ACTIVE`, depth 0, `joinedVia OWNER_BOOTSTRAP`.
After that the variable is inert.

## Consequences

- Positive: no admin tooling; safe because it requires a code texted to that number.
- Negative: changing owners later needs a deliberate data change.

## Alternatives considered

- **Seed the owner in production:** the seed is localhost-only by design.
- **First user becomes owner:** anyone could race Yoyo.
