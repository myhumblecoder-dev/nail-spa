Closes #

## What changes for the user

<!-- One or two sentences. For a release PR (develop → main), list what ships. -->

## Why

## Red → green

<!-- For each logic change: the test name and that it failed before the change (ADR 0060). -->

## Checks

- [ ] Server: `pnpm lint && pnpm build && pnpm typecheck && pnpm exec vitest run`
- [ ] iOS: `scripts/ios-test.sh unit` (or not touched)
- [ ] iOS flow or an API a flow calls changed: `scripts/ios-test.sh ui` (or not touched)
- [ ] Bug fix reproduced locally first, and the PR says what is proven vs. hypothesised
- [ ] ADR added or superseded if this makes or changes a decision (or none needed)

## Production impact

- [ ] **Schema:** no change / additive only / **destructive** (needs a written plan and the owner's OK)
- [ ] **Live iOS build:** the API still works for the version in TestFlight / the App Store
- [ ] **Needs a new iOS build** to reach users
