# 0086. The phone step: a blocked number removes a newcomer, links merge under one lock, code attempts are rate limited

- Status: Accepted
- Date: 2026-12-01
- Deciders: Server engineer (S3.3, #11), pending orchestrator review
- Related: [architecture §2.4](../architecture.md#24-account-linking-the-phone-is-the-person), [§2.5](../architecture.md#25-admission-state-machine), [§8.1](../architecture.md#81-rate-limits-postgres-fixed-windows-srclibratelimitts), [0031](0031-verified-phone-links-providers.md), [0033](0033-phone-verification-required.md), [0035](0035-owner-bootstrapped-by-owner-phone.md), [0037](0037-no-enumeration.md), [0038](0038-rate-limits-in-postgres.md), [0039](0039-block-list-hmac-identity-key.md), [0069](0069-identical-neutral-responses.md), [0074](0074-removed-members-refused-by-default.md)

## Context

ADR 0031 says a phone held by a removed or blocked identity is "refused,
neutrally", and S3.3 says the caller then sees `me.stage "removed"`. The stage
is computed from the row (`admissionStage()`), so something must be stored for
that to hold on the next `/me`. ADR 0031 and 0035 also each depend on a read
("this user is empty", "no owner exists") still being true when the write
lands. And architecture §8.1 limits code *sends* but not code *guesses*;
Twilio caps guesses per verification, the fake does not.

## Decision

- **A blocked number** (a `phone` block row, or a number on a `REMOVED` user)
  verified by a `PENDING` caller sets that caller `status REMOVED` with
  `removedAt`. The number is not stored and no new block rows are written; the
  answer is `200 {me}` with stage `removed`, the same screen as any refusal.
  The session stays, as for any removed member (ADR 0074). An admitted
  (`ACTIVE`) caller is never removed by typing a number: they get
  `403 phone_unavailable` and nothing changes (only the owner removes).
- **Who may be merged away**: a `PENDING` `CLIENT` with no join request,
  bookings, messages, invites sent or used, notes or vouch questions. Only into
  an `ACTIVE` member. Their `Account`s and device tokens move to the member,
  the empty user is deleted (its sessions with it) and a new session is
  created for the member. The member keeps their name. Any other holder gives
  `409 phone_in_use`.
- **One advisory lock** (`pg_advisory_xact_lock`) serialises every phone
  claim, and the decision is read and written inside it, so owner bootstrap
  happens once and a link never merges a user who just became non-empty.
- **The re-issued session** goes to the app as `{token, expires, me}` and to
  the website as the session cookie only (never in a body script can read).
  The carrier is the one the request used (`Authorization` present → bearer).
- **Code attempts are limited**: `phone-check:user:<id>:phone:<hmac>` 5 per
  10 minutes (stands in for "attempts per code"), `phone-check:phone:<hmac>`
  10/hour, `phone-check:ip:<ip>` 50/day, all answering the same
  `429 too_many_codes` as sends, so clients have one copy for "slow down".
  The per-user send limit uses two keys (`…:hour`, `…:day`) because a
  `RateLimit` row is `(key, windowStart)` and both windows start together at
  midnight UTC.
- **Before the code is approved** nothing about the number is read: a wrong
  code, an expired code and every limit answer the same for every number.

## Consequences

- Positive: `/me` says `removed` for the blocked newcomer on every device and
  every later sign-in with that provider, with no new plaintext or HMAC kept.
- Positive: the bootstrap and link races are proven on Postgres
  (`src/lib/accountLink.db.test.ts`).
- Negative: a person who innocently got a recycled number that belonged to a
  removed client is shown the removed screen; the owner can admit them by
  hand. Rare at one studio, and the alternative leaks the block list.
- Negative: a removed-at-phone-step user is a `REMOVED` row with no phone and
  no `admittedAt`; owner lists that show removed members should not assume
  they were ever admitted.
- Follow-ups: S12's phone change keeps `phone_unavailable` and
  `phone_in_use` as decided here. The real Twilio Verify (S11.1) must map
  Twilio's "no pending verification" 404 to `expired: true`.

## Alternatives considered

- **Answer `removed` but store nothing**: `/me` would show `needs_phone`
  again, contradicting the answer and the story.
- **Also block the newcomer's provider `sub` and email**: stronger, but it
  writes block rows without the owner's removal decision; the phone row
  already catches them each time.
- **Rely on `User.phone @unique` alone for bootstrap**: it does stop two
  owners holding one number, but not a link merging a user that gained a
  request between read and write. One lock covers both.
- **A separate `too_many_attempts` error for guesses**: one more copy key in
  both clients for the same advice.
