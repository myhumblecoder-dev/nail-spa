# 0061. Branch flow feature → develop → main, without branch protection

- Status: Accepted
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [architecture §12](../architecture.md#12-branching-and-release), [AGENTS.md "Production is one push away"](../../AGENTS.md#production-is-one-push-away), [0017](0017-db-push-guarded-to-production-additive-only.md)

## Context

A push to `main` deploys to production immediately and pushes the schema. The
repository is private on GitHub's free plan, which offers no branch protection
or rulesets for private repos.

## Decision

- `feat/*`, `fix/*`, `docs/*`, `chore/*` → PR into `develop` → release PR
  `develop → main` titled `Release: <what users get>`. Merging the release PR is
  the production deploy, and only the owner (or an agent with the owner's
  explicit OK for that PR) merges it.
- Nobody pushes to `main`. Defences are practice plus two local guards from
  Roughly: `.githooks/pre-push` and `.claude/hooks/guard-bash.mjs`.

## Consequences

- Positive: a staging branch and a deliberate release step at no cost.
- Negative: nothing server-side stops a direct push or a red merge.
- Follow-ups: if the org moves to GitHub Team, require both CI workflows behind
  a skip-safe gate job (a path-filtered required check never reports).

## Alternatives considered

- **GitHub Team for protection:** cost; revisit later.
- **Trunk-based on `main`:** every merge is a production deploy.
