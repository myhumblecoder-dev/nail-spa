# 0099. iOS request card: a decided card opened to decide counts as gone; refusals use fixed copy; People state lives in the Router

- Status: Accepted
- Date: 2026-12-03
- Deciders: iOS engineer (S7.7), orchestrator
- Related: [ux-design §4.6](../ux-design.md#46-owner-request-card), [ux-design §4.10](../ux-design.md#410-notification-tap-routing), [architecture §10.4](../architecture.md#104-links), [0003](0003-secret-phrase-request-door.md), [0065](0065-owner-tabs.md), [0070](0070-approved-requester-invited-by-first-confirmer.md), [0082](0082-router-held-routes-and-push-tap-ui-test.md), [0095](0095-request-card-built-in-two-idempotent-steps.md), [0097](0097-owner-request-decisions.md)

## Context

ux §4.10 says a push for a request that is already decided lands on the tab
root with "That request has already been decided." The Router does that for a
detail fetch that answers `404` ([0082](0082-router-held-routes-and-push-tap-ui-test.md)),
but `GET owner/requests/<id>` answers `200` with a decided card, because Yoyo
also opens decided cards from her Decided list (ux §4.6,
[0097](0097-owner-request-decisions.md)). The decision route has three `409`s
that mean different things to her, one of which (`requester_unavailable`)
must not say the request was decided. And three places must land on People ›
Requests, not on Clients: a request push, Today's "Needs you" row, and a
card that turns out to be gone.

## Decision

- **Two destinations for one card.** `Destination.request(id:)` is a card
  opened to decide: from a push or link (`/owner/requests/<id>`) or the Ready
  and Confirming lists. If it loads `APPROVED` or `DECLINED`, the app treats
  it as gone, exactly like a `404`: `Router.targetMissing` pops to People ›
  Requests with the ux §4.10 banner. `Destination.decidedRequest(id:)` is the
  same card from the Decided list and is always shown, read-only.
- **Buttons only on `WITH_OWNER`** ([0003](0003-secret-phrase-request-door.md)).
  Confirming and decided cards show the facts with no Approve or Decline.
- **Refusals map to fixed copy** (`DecisionFailure`): `404` and `409
  already_decided` → gone (back to Requests with the banner); `409 not_ready`
  → "This request is still waiting on the people they named."; `409
  requester_unavailable` → "This person can't join through this request any
  more." and the card reloads, never "already decided"; anything else → the
  server's message or the generic line.
- **People's segment and the Requests filter live in the Router**
  (`peopleSection`, `requestsFilter`), with the tabs and stacks. A request
  route and a gone card select Requests; Today's "Needs you" row calls
  `showRequests()` (Ready); a decision calls `requestDecided()` (Decided).
  Leaving owner mode resets both.
- **The approve dialog's "confirmed by"** is the card's `facts.confirmedBy`
  name, shown as plain text with no link: that member may since have left
  ([0070](0070-approved-requester-invited-by-first-confirmer.md), [0095](0095-request-card-built-in-two-idempotent-steps.md)).
- **Request DTOs decode leniently**: only `id` is required; unknown statuses,
  outcomes and warnings are `.unknown` (an unknown warning is not shown, an
  unknown status is read-only), so a newer server never breaks a shipped build.

## Consequences

- Positive: a stale push never shows Approve on a decided card, and the
  banner matches the 404 path; Yoyo is never told someone else decided a
  request nobody decided.
- Negative: the card makes one fetch before it knows it is gone, so a
  decided push shows the card's loading state for a moment.
- Negative: the dialog's "confirmed by" is the card's prediction; the server
  computes `invitedBy` from the live answers at approve time ([0097](0097-owner-request-decisions.md)),
  so in a rare race the two can differ.
- Follow-ups: S8.2 replaces the Clients placeholder in the same segment.

## Alternatives considered

- **A server `404` for decided cards on a "to decide" fetch:** a second
  server mode for one screen; the status already says it.
- **Show a decided card from a push read-only with no banner:** contradicts
  ux §4.10 and the issue's scenario.
- **Show the server's `message` for every `409`:** the copy would change with
  the server and could not be tested here; the codes are the contract.
- **Segment state in `@State` inside PeopleView:** a push or Today's row
  could not select Requests.
