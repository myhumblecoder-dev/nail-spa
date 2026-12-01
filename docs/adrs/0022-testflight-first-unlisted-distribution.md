# 0022. TestFlight first, then Unlisted App Store distribution

- Status: Accepted
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [architecture §10.6](../architecture.md#106-distribution-and-app-review), [PRD §13](../PRD.md#13-release-plan), [0023](0023-app-review-demo-account.md)

## Context

The app serves one private studio. Public search listing invites the "app for a
single business" review question and strangers who cannot get in anyway.

## Decision

- Yoyo installs through an external TestFlight group (one tester, no public
  link). CD (`ios-cd.yml`) is a manual workflow that spends a build number and
  runs only with the owner's OK.
- After the first App Store approval, request **Unlisted App distribution**:
  reachable by direct link only, never in search.

## Consequences

- Positive: early real use without a public listing; fits a private studio.
- Negative: Unlisted is granted at Apple's discretion; clients need the direct link.

## Alternatives considered

- **Public App Store listing:** wrong audience, more review risk.
- **TestFlight forever:** 90-day build expiry and a tester cap; not for clients.
