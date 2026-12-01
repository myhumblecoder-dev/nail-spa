# 0060. Test-driven development: red, green, refactor

- Status: Accepted
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [architecture §11](../architecture.md#11-testing), [AGENTS.md "Definition of done"](../../AGENTS.md#definition-of-done), [0057](0057-local-first-testing-with-fakes.md)

## Context

Most code is written by agents. A test written after the code tends to assert
what the code does rather than what the issue asks, and would not fail if the
change were reverted.

## Decision

- Behaviour changes start with a failing test (**red**) that states the
  acceptance criterion, then the least code to pass it (**green**), then cleanup
  with tests still green (**refactor**).
- Rules live as pure functions in `src/lib` taking `now` and data as arguments,
  tested with Vitest beside the code; routes are tested with `@/lib/db` and
  `@/lib/apiAuth` mocked; iOS logic in plain types with XCTest; one XCUITest
  smoke test per flow.
- A bug fix starts with a test that reproduces the bug.

## Consequences

- Positive: tests describe behaviour and catch regressions; reviewers can check
  that tests fail without the change.
- Negative: slower first commit per change.

## Alternatives considered

- **Tests after the code:** weaker tests, easy to skip.
- **No mandated method, coverage target only:** coverage measures lines, not behaviour.
