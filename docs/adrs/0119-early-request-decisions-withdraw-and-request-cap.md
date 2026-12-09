# 0119. Yoyo may decide a request while it is still confirming; a requester may withdraw a pending request and resend, up to three requests per account

- Status: Accepted
- Date: 2026-12-07
- Deciders: Owner (Thomas Gooch; asked for both changes after a TestFlight tester got stuck, 2026-12-07), orchestrator, server engineer
- Amends: [0003](0003-secret-phrase-request-door.md) (only from `WITH_OWNER`, and one request per identity ever), [0097](0097-owner-request-decisions.md) (decisions only from `WITH_OWNER`, `409 not_ready`), [0037](0037-no-enumeration.md) (one request per identity, and the withdraw's own limit). The rest of each stands.
- Related: [PRD §4.3](../PRD.md#43-door-2--request-with-the-secret-phrase), [architecture §2.5](../architecture.md#25-admission-state-machine), [§4](../architecture.md#4-api-surface), [§5.4](../architecture.md#54-join-requests), [§8.1](../architecture.md#81-rate-limits-postgres-fixed-windows-srclibratelimitts), [0019](0019-api-v1-contract-compatible-with-live-ios.md), [0069](0069-identical-neutral-responses.md), [0087](0087-join-request-name-rules-and-deferred-asks.md), [0094](0094-vouch-answers-once-while-confirming.md), [0098](0098-cron-tick-jobs-and-request-deadlines.md), [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md)

## Context

A TestFlight tester sent a join request naming people who are not members.
Nobody could vouch, so it sat `CONFIRMING` for the full 48 hours. Yoyo could
not act on it, because [0003](0003-secret-phrase-request-door.md) and
[0097](0097-owner-request-decisions.md) let her decide only from `WITH_OWNER`
(`409 not_ready` before). The requester could not fix it either, because one
`JoinRequest` per identity, ever (`requesterId @unique`), meant their only
way back in was a new Apple ID. The owner asked for both ways out. Each one
can leak something [0037](0037-no-enumeration.md) protects, so each needs a
limit.

## Decision

**(a) Yoyo decides early.** `POST owner/requests/[id]/decision` accepts a
request that is `CONFIRMING` as well as `WITH_OWNER` (`DECIDABLE_STATUSES` in
`src/lib/membership.ts`). Approve and decline are the same conditional updates
as in 0097, now `WHERE status IN ('CONFIRMING', 'WITH_OWNER')`, and they send
the same `request_approved` / `request_declined` pushes under the same keys.
`409 not_ready` is no longer sent. An early approve with no YES sets
`invitedById` null (0070 already allows this). `FILTERED` stays invisible and
can never be decided: `404` as before.

An early decision ends the confirming stage for good, using rules that
already exist. A confirmation counts only while its request is `CONFIRMING`
([0094](0094-vouch-answers-once-while-confirming.md)), so a member's open ask
drops out of `GET /confirmations`, answering it gives `409 closed`, and the
`vouchAsks` job resends none. `maybeHandToOwner`, and the cron's hand-over and
deadline steps ([0098](0098-cron-tick-jobs-and-request-deadlines.md)), move
only `CONFIRMING` rows. A card is built only for `WITH_OWNER`, and the cron
declines only `FILTERED` with `decidedAt` null. So nothing later cards Yoyo,
declines the request, or notifies anyone about it. An early-decided card
keeps facts computed from its rows and a `null` summary, because the template
would say "didn't answer by the deadline", which is not true.

The owner list and detail cards gain `canDecide` (additive): true while
`CONFIRMING` or `WITH_OWNER`. The app shows Approve and Decline from that flag,
not from its own reading of `status`.

**(b) The requester withdraws.** `DELETE /api/v1/join-request` (signed in)
deletes the caller's request when they are at `request_pending`. That covers
`CONFIRMING`, `WITH_OWNER` and `FILTERED`, and all three answer byte for byte
the same `200 {stage: "needs_door"}` after the same queries. Deleting the row
cascades its confirmations: a member's ask disappears, and its push opens the
existing `404`. Yoyo's card, if she had one, is gone the same way, and its push
route answers the existing `404` (as for a request an invite admitted, 0090).
`request_declined` stays final: `409 not_pending {stage}`. A double tap that
finds nothing to withdraw gets the same `200`. The work runs in one
transaction under the user row's `FOR NO KEY UPDATE` lock
(`lockLiveUserForWrite`), so a withdraw, a resend, a double tap and an account
deletion all serialise on that row. A decision that commits first wins (the
delete is conditional on a pending status), and the answer then gives the new
stage.

**The cap.** `User.joinRequestCount Int @default(0)` (additive) counts every
stored request, inside the transaction that stores it. `JOIN_REQUEST_CAP = 3`.
A withdraw is refused at the cap with `409 request_limit`, so nobody
withdraws into a door they can no longer use. Their last request stays and
runs its course. As a second line of defence, a submit past the cap (reachable
only if a request disappears some other way) is stored `FILTERED` and answered
with the usual `202`, like the IP limit: no visible lockout on the submit
(0037). Rows from before the column read 0 while holding one request, so the
cap treats 0 as 1 and the withdraw writes 1. `GET /me` gains
`canWithdrawRequest` (additive). It is true at `request_pending` while the
count is under the cap, and is computed from the caller's own count alone,
never from the request's status. The `join-request:ip` limit (20 a day) still
applies on top.

**What the capped requester sees.** `/me` says `canWithdrawRequest: false`,
so the app does not offer the button. A direct call gets `409 request_limit`
with a plain message. The request itself carries on as normal: it is decided,
or declined at its deadline.

## Consequences

- Positive: a mistyped or made-up name no longer strands anyone for 48 hours.
  Yoyo can act at once, and the requester can correct their request without a
  new Apple ID.
- Positive: withdrawing reveals nothing. The answer and the refusals depend
  only on the caller's own row, never on whether the request was filtered.
  Each account gets at most three tries of the phrase, not an unlimited
  number.
- Negative, the enumeration trade-off (the owner's choice): **an early
  decision reaches the requester before the 48 hours are up, which tells them
  the phrase was right.** Only a real request can be decided early. A
  `FILTERED` one always runs the full window before its neutral decline. A
  decline that arrives early is therefore a signal that a late one is not. The
  owner chose responsiveness over hiding this. With the cap it is worth at most
  three guesses per Apple ID, and the right phrase already shows itself to
  anyone a member vouches for or Yoyo approves.
- Negative: withdrawing a `CONFIRMING` request has already asked the members
  it named. They may notice the ask vanish. That is no more than a decline
  would tell them.
- Negative: a hand-over racing an early decision can push "New request" to
  Yoyo a moment after she decided it (the card build checks `WITH_OWNER` before
  storing, then sends). The card it opens is the decided one, which is harmless.
- Negative: one extra column, and a write to the user row on every submit.
- Follow-ups: the iOS app reads `canDecide` on the confirming list and detail
  to show Approve and Decline, and `canWithdrawRequest` on the request-sent
  screen to offer "Withdraw and send again" (`DELETE /api/v1/join-request`,
  then the door form). The live build ignores both fields and never sees
  `not_ready` again. It just keeps its read-only confirming card until updated.

## Alternatives considered

- **Let the requester edit the names in place:** a second path that re-matches
  members and re-asks them, with its own races against answers and the cron.
  Withdraw-and-resend reuses the submit path, its no-enumeration rules and its
  rate limit.
- **Refuse a submit past the cap with an error:** it reveals nothing about the
  phrase, but it would leave a capped user at `needs_door` facing a form that
  can never work. Refusing the withdraw instead keeps them at
  `request_pending`, where the request still means something. The submit-side
  `FILTERED` is the backstop.
- **Count withdrawals instead of submissions:** it would miss requests that end
  some other way, and it gives no backstop at submit.
- **Early decline only for requests with no matched member:** it narrows the
  signal but not to zero, and the owner wanted to decide any confirming
  request.
- **Make early declines wait until the deadline before notifying:** this hides
  the signal, but the requester waits out the 48 hours anyway, which is the
  problem the owner asked to fix.
