# 0011. The owner has no web UI in v1

- Status: Accepted
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [PRD §11](../PRD.md#11-platforms), [architecture §13](../architecture.md#13-repository-layout), [ux-design §3.1](../ux-design.md#31-role-routing-both-platforms), [0014](0014-one-ios-app-two-modes.md)

## Context

Yoyo runs the studio from her iPhone. A web owner console would double the
owner screens to build and secure.

## Decision

Owner screens exist only in the iOS app. If the owner signs in on the web, the
site shows "Open the app on your iPhone". The owner API (`/api/v1/owner/*`)
remains plain HTTP, so a web owner view could be added later without server
changes.

## Consequences

- Positive: half the owner UI work; one place to secure.
- Negative: Yoyo needs her phone to run the studio.

## Alternatives considered

- **Web owner dashboard:** more surface, no ask from Yoyo.
