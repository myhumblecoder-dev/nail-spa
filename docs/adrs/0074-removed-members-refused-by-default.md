# 0074. `requireSignedIn` refuses removed members unless a route opts in

- Status: Accepted
- Date: 2026-11-30
- Deciders: Orchestrator (review of PR #85)
- Related: [architecture §3](../architecture.md#3-authorization), [0036](0036-owner-only-data-location-shape-scope.md), [0069](0069-identical-neutral-responses.md), [0040](0040-account-deletion-tombstone.md)

## Context

A removed member keeps a session until removal deletes it, and may sign in
again (the block list stops re-admission, not sign-in). `requireSignedIn`
guards the pre-admission routes (phone, terms, invite redeem, join request).
If it lets a `REMOVED` user through, each of those routes must remember to
refuse them itself, and one forgotten check reopens a door that removal shut.
A removed member still needs three things: `/me` (to see the neutral screen,
[0069](0069-identical-neutral-responses.md)), sign-out, and account deletion
([0040](0040-account-deletion-tombstone.md)).

## Decision

- `requireSignedIn(request)` answers `403 {error: "forbidden"}` for a
  `REMOVED` user.
- A route that must serve them passes `requireSignedIn(request, { allowRemoved: true })`.
  Only `GET /api/v1/me`, `POST /api/v1/auth/signout` and `DELETE /api/v1/me`
  do so.
- `requireMember` and `requireOwner` are unchanged (a removed member is never
  `active`).

## Consequences

- Positive: refusing is the default; letting a removed member in is a visible
  opt-in that review can check.
- Negative: one more option on the guard.

## Alternatives considered

- **Let every signed-in route check status itself:** the check is easy to forget.
- **Delete sessions at sign-in for removed users:** they could not then see
  the neutral screen or delete their account.
