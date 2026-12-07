# 0094. Vouch answers: only the matched member, once, while the request is confirming; the last answer hands it to Yoyo

- Status: Accepted; the hand-over backstop amended by [0098](0098-cron-tick-jobs-and-request-deadlines.md)
- Date: 2026-12-02
- Deciders: Server engineer (S7.2), orchestrator
- Related: [architecture §4](../architecture.md#getting-in), [architecture §5.4](../architecture.md#54-join-requests), [ux-design §4.3](../ux-design.md#43-member-confirmation-kara-lee-says-she-knows-you), [0003](0003-secret-phrase-request-door.md), [0037](0037-no-enumeration.md), [0070](0070-approved-requester-invited-by-first-confirmer.md), [0090](0090-invite-redeem-transaction-and-who-gets-the-text.md)

## Context

[0003](0003-secret-phrase-request-door.md) says each matched member answers
Yes/No with an optional note, and Yoyo gets the card when both have answered
or after the deadline. It does not say whether an answer can be changed,
whether a late answer still counts, what a member sees when she reopens the
link, or what happens to names that matched nobody. A member's answer also
decides who becomes `invitedById` on approval ([0070](0070-approved-requester-invited-by-first-confirmer.md)),
so it must not be overwritten by a second tap.

## Decision

- **Scope.** Every read and write is `memberId = caller`. Another member's
  confirmation id, a missing one, or one whose request was deleted (the
  requester admitted by invite, [0090](0090-invite-redeem-transaction-and-who-gets-the-text.md))
  is the same `404 not_found`.
- **Once, while it counts.** The answer is one conditional update (`answer IS
  NULL`, the request `CONFIRMING`, `deadlineAt > now`). A second answer is
  `409 already_answered` and the first stands. After the deadline or once the
  request left `CONFIRMING`, an answer is `409 closed`: the card is built from
  what was said in time, and the cron and Yoyo never see a late change.
- **State precedence: `answered` > `closed` > `open`.** A member who answered
  is told so whatever happened since, so reopening her link never tells her
  that the other named member answered or that Yoyo decided. An unanswered ask
  is `closed` as soon as the deadline passes, before the cron runs.
- **Hand-over.** After each answer, `maybeHandToOwner` (run after the
  response) checks the confirmations with a member. When all of them have an
  answer, it moves the request `CONFIRMING → WITH_OWNER` with a conditional
  update and only the winner builds the card, so the other member's answer or
  the cron racing it cannot build two. Names that matched nobody never hold a
  request up; a request with no matched member at all waits for its deadline.
- **The note** is optional, trimmed, at most 280 characters, and blank means
  none. Only Yoyo reads it; no client response includes it, the member's own
  included.

## Consequences

- Positive: one answer per member, provably (Postgres tests race six taps);
  the card is built once; the member's view leaks nothing about the other
  member or the decision.
- Negative: a member who taps the wrong answer cannot fix it in the app; she
  can tell Yoyo directly. A member who answers a minute after the deadline is
  told it is sorted.
- Follow-ups: S7.3 replaces the `buildRequestCard` stub. The hand-over runs in
  `after()`. If it fails before the status update, the request stays
  `CONFIRMING` until the deadline cron (S11.2) moves it. If it fails after the
  update (the card build throws or times out), the request is `WITH_OWNER`
  with no card and no owner notice, which the deadline cron does not look at:
  S7.3 or S11.2 must also build cards for `WITH_OWNER` requests with
  `ownerNotifiedAt` null. Until S11.2 lands there is no cron at all, so
  requests that only it would move stay `CONFIRMING`, and develop is not
  released between this story and S7.3.

## Alternatives considered

- **Let a member change her answer until Yoyo decides:** the card and
  `invitedById` could shift under Yoyo while she reads it.
- **Accept late answers until Yoyo decides:** the card would be stale or need
  rebuilding, and the deadline would mean nothing.
- **`closed` outranks `answered`:** reopening the link would tell the member
  that the request moved on, i.e. that the other person answered.
- **Hand over when the request has no matched member:** nothing triggers it
  but an answer; the deadline cron already covers it.
