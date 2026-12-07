# 0088. Clear-pause is timestamped so undoing an older no-show can't erase a newer one; removal and the client list's scope

- Status: Accepted; removal blocks the Apple `sub` and email only and sends no text, amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md)
- Date: 2026-12-01
- Deciders: Orchestrator (S9.3 review, issue #30 comment), server-engineer (S8.1)
- Supersedes: [0083](0083-owner-booking-actions-and-closing-days.md) in part (undoing a no-show takes one off the count only if it was marked after the last clear-pause, where 0083 always took one off, floored at 0). The rest of 0083 stands.
- Related: [0006](0006-no-show-pause.md), [0039](0039-block-list-hmac-identity-key.md), [0069](0069-identical-neutral-responses.md), [0070](0070-approved-requester-invited-by-first-confirmer.md), [0074](0074-removed-members-refused-by-default.md), [architecture §5.2](../architecture.md#52-booking), [§5.5](../architecture.md#55-removal-and-the-block-list)

## Context

Clear-pause resets `noShowCount` to 0 ([0006](0006-no-show-pause.md)), and
marking a `NO_SHOW` visit complete undoes it, taking one off the count
([0083](0083-owner-booking-actions-and-closing-days.md)). Without knowing
when each happened, undoing a miss from before the clear takes off a miss
from after it: miss A, B (paused) → clear → miss C (count 1) → undo A → count
0, and C is forgotten. S8.1 also builds removal, the client list and the tree,
which leave a few scope questions the PRD and architecture don't answer.

## Decision

- **Timestamps (additive columns).** Clear-pause writes `User.pauseClearedAt`
  along with `noShowCount = 0, bookingPaused = false` (`booking.clearPause`).
  Marking a no-show writes `Booking.noShowAt`.
- **Undo rule.** Undoing a no-show (`complete` on `NO_SHOW`) always makes the
  visit `COMPLETED` without a day hold, as 0083 says, but changes the client's
  counts (`undoNoShow`) only when `booking.missCountsSinceClear(noShowAt,
  pauseClearedAt)`: never cleared, or marked after the last clear. A null
  `noShowAt` predates the column, so it predates every recorded clear and
  doesn't count.
- **Clear-pause and removal take the client's row lock** (`FOR NO KEY UPDATE`,
  the one bookings and Yoyo's booking actions take), so a clear, a no-show, a
  removal and the client's own booking never interleave.
- **Removal (architecture §5.5).** It cancels every `BOOKED` visit that has
  not started (cancelled by `SYSTEM`, through `bookingService.cancelForRemoval`,
  so `dayHold` is released by `holdState` as for any cancel). A visit that
  already started stays for Yoyo to mark. One neutral `removed` text after the
  commit (key `removed:<userId>`) covers the cancellations; no per-visit
  cancel texts. Block rows cover the phone, the profile email, every account
  email and every Apple/Google sub (`createMany` with `skipDuplicates`). A
  member already removed gets a 200 that changes and sends nothing. Only an
  `ACTIVE` client can be removed: the owner is `400 cannot_remove_owner`; a
  `PENDING` person (owner ruling: declining their request covers it), a
  `DELETED` tombstone (nothing left to block) or the App Review demo account
  is 404.
- **Who is "a client" on the owner routes.** Role `CLIENT`, status `ACTIVE` or
  `REMOVED`, and not the App Review demo account (owner ruling: it isn't a
  real client). Removed clients are listed apart (`removed`) and keep their
  notes, which Yoyo can still add to and edit. Clear-pause is for `ACTIVE`
  clients only. The demo account is in no list, search or tree, and its id is
  a 404 on every owner client route, since nothing needs to reach it there.
- **The tree** is `{roots: [...]}`: Yoyo first, then anyone with no inviter
  (a requester approved with no YES, [0070](0070-approved-requester-invited-by-first-confirmer.md))
  as a root of their own, so no one is dropped. Removed and deleted members
  stay in it so their invitees' branches don't vanish.

## Consequences

- Positive: an undo after a clear can never erase a newer miss; the rule is a
  pure function with a test of the issue's exact sequence, and a Postgres test
  runs it through the real actions.
- Positive: removal can't race a booking, and the removed member gets one
  text, not one per visit.
- Negative: two more nullable columns.
- Follow-ups: the iOS client screens (S8.2) read these shapes.

## Alternatives considered

- **Compare with `Booking.updatedAt`:** it moves on any later edit (marking an
  owed visit unpaid), so it isn't when the miss was marked.
- **Compare the visit's date with the clear:** Yoyo can mark a miss days after
  the visit, after a clear, and it should count.
- **Keep 0083's "floor at 0" only:** gets the count wrong whenever a miss
  follows the clear, which is the case the S9.3 review found.
