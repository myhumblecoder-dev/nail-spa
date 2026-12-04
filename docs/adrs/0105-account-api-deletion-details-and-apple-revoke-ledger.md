# 0105. Account API: the owner can't delete herself, deletion also takes the join request and vouch words, and the Apple revoke runs after the commit with its outcome in the Notice ledger

- Status: Accepted; phone fields, the phone-claim lock and the phone change amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md)
- Date: 2026-12-03
- Deciders: server-engineer (S12.1, #50), orchestrator
- Related: [0040](0040-account-deletion-tombstone.md), [0041](0041-apple-token-revocation-on-deletion.md), [0035](0035-owner-bootstrapped-by-owner-phone.md), [0039](0039-block-list-hmac-identity-key.md), [0055](0055-idempotent-sends-via-notice.md), [0056](0056-provider-seams-with-fakes.md), [0074](0074-removed-members-refused-by-default.md), [0086](0086-phone-step-outcomes-and-attempt-limits.md), [architecture §4](../architecture.md#auth-and-account), [§5.1](../architecture.md#51-membership), [§10.5](../architecture.md#105-account-deletion-privacy), [§14.5](../architecture.md#145-provider-seams-and-fakes)

## Context

ADR 0040 fixes what a deletion keeps and wipes, and ADR 0041 says the Apple
tokens are revoked with a code the app sends. Building `DELETE /api/v1/me`
left questions neither answers. The owner bootstrap is inert once an owner has
existed (ADR 0035), so an owner who deletes herself leaves the studio
ownerless for good (review of PR #98). A join request keeps the name the
person typed and a card built on it, and a vouch answer can carry a note the
member wrote to Yoyo; the PRD says deletion "removes personal data, except
block-list entries" (PRD §7). A revoke is a network call to Apple that can
fail, and the code it needs is single-use and short-lived. And a phone-step
link that has already read a member as `ACTIVE` could still move a sign-in onto
her while she is being deleted.

## Decision

- **The owner can't delete her account in the app**: `400
  {error: "owner_cannot_delete"}`, nothing written, until a handover flow
  exists. Any other signed-in person may delete, at any stage, removed members
  included (ADR 0074).
- **The tombstone** (`src/lib/deletion.ts`, one transaction) is ADR 0040's
  list, plus:
  - `phoneVerifiedAt` and `smsOptedOutAt` are cleared with the phone;
  - the person's own `JoinRequest` is deleted (with its confirmation rows);
  - the `note` on every vouch answer they gave is cleared; the YES/NO stays,
    because another requester's card rests on it;
  - the invite they redeemed keeps `usedAt` (it stays used, and the inviter's
    list still says "joined") but gets `toPhone: ""` and `usedById: null`, so
    no row holds their number or points at them. Its `inviteeName` stays: it
    is the label the inviter typed, part of the inviter's own record.

  Kept: depth, `invitedById`, `joinedVia`, past bookings, invites they sent
  (unusable, since redeeming needs an `ACTIVE` inviter), and every
  `BlockedIdentity` row. Other members' unredeemed invites addressed to the
  number are the inviters' records: they are not touched and expire as usual.
- **Deletion frees the number.** The phone is wiped and the join request is
  deleted, so whoever verifies that number next is a new person with no
  history, unless the number is on the block list. A requester who was
  declined (not removed) can therefore delete, sign up again and send a new
  request: "one request per identity, ever" holds per account, and Yoyo sees
  it as a new request. Only a removal blocks a number for good (ADR 0039).
- **No write outlives the deletion.** Any write that adds something of the
  user's (a message, a device token, a vouch answer, a join request) first
  takes `SELECT … FOR SHARE` on their row and refuses if it is `DELETED`
  (`src/lib/liveUser.ts`); `PATCH /me` updates only a row that isn't
  `DELETED`. An insert alone takes only the foreign key's KEY SHARE lock,
  which deletion's FOR NO KEY UPDATE doesn't block, so without this a write
  racing a deletion could land after the wipe. A refused write answers `401
  signed_out` (or the neutral answer the route already gives).
- **Upcoming visits** are the ones a removal cancels (`BOOKED`, not yet
  started), cancelled by `SYSTEM` through `bookingService.cancelForRemoval`,
  the one path that releases `dayHold`. After the commit Yoyo gets the usual
  "Cancelled" push for each (`owner_booking_cancelled`, key
  `owner-booking-cancelled:<bookingId>`, the name read before it was wiped).
  The person who deleted gets no text: their number is gone.
- **Locks**: deletion takes the phone-claim advisory lock (`CLAIM_LOCK`, the
  one `claimVerifiedPhone` takes) and then the user's row lock, so a link
  either finishes first or finds the number free afterwards.
- **Apple revoke runs after the answer.** Once the deletion has committed the
  route answers, and schedules the revoke with Next's `after()`
  (`revokeAppleTokens`), so the person never waits on two calls to Apple. It
  runs only for a person with an Apple `Account`, through a new provider seam (`getProviders().appleRevoke`,
  `APPLE_REVOKE_PROVIDER` = `fake` | `apple`, fake by default outside
  production, refused in production like the others). The real provider mints
  a 5-minute ES256 client secret from `AUTH_APPLE_KEY_ID`,
  `AUTH_APPLE_PRIVATE_KEY` and `APNS_TEAM_ID` with `AUTH_APPLE_BUNDLE_ID` as
  the client, exchanges the code at `/auth/token` and revokes the refresh
  token (else the access token) at `/auth/revoke`. It never throws.
- **The outcome is one `Notice` row**, `apple-revoke:<userId>`, channel
  `apple`: `sent`, or `failed` with an error code only (`no_code`,
  `token_invalid_grant`, `not_configured`, `network`, ...), never the code or a
  token. A failure never blocks or undoes the deletion and is not retried (the
  code can't be reused): it is written with `attempts = MAX_ATTEMPTS`, so it
  stays visible as `failed` but `retryable()` never offers it. An Apple user
  deleting without a code (the website) is recorded as `failed` / `no_code`.
- **API**: `DELETE /api/v1/me {confirm: "DELETE", appleAuthorizationCode?}`
  answers `200 {ok: true}` once committed, and clears the session cookie when
  the request came by cookie; a missing or different `confirm` is `400
  confirm_required`; an `appleAuthorizationCode` that isn't a string of at
  most 2048 characters is ignored, not refused; a second request that waited
  on the first gets `401 signed_out`. `PATCH /api/v1/me {name}` takes the
  phone step's name rule (`personName`, 1–60) and writes only the name,
  answering the `/me` DTO, else `400 bad_name`.
- **A phone change** is phone/start + phone/check as ADR 0086 already decided:
  no new rule.
- **Dev sign-in** answers `404 unknown_persona` for a deleted persona.

## Consequences

- Positive: the studio can't lose its owner by a tap; nothing the person typed
  survives in a request or a vouch note, and no invite holds their number; a
  revoke failure shows in the ledger instead of only a log line, without
  sitting in the retry list forever.
- Positive: the delete answer doesn't wait on Apple.
- Negative: messages, device registration, vouch answers and join requests
  each take a share lock on the user's row: a little contention with the
  user's own bookings, which is nothing at this scale.
- Negative: a revoke that dies with the function after the answer (a crash
  inside `after()`) leaves no ledger row; the deletion stands.
- Positive: no schema change. `Notice.channel` is a string; `apple` is a new
  value, not a new column.
- Negative: an owner who wants out needs the developer until a handover exists.
- Negative: names already narrated into stored text (another requester's
  `facts` and `summary`, a stored briefing) keep the person's name; they are
  Yoyo's records about someone else and are not rewritten.
- Negative: a failed revoke leaves the Apple grant in place; the person can
  remove it in their Apple ID settings. The App Store asks for the attempt.
- Follow-ups: a handover flow for the owner, if she ever needs one. Whether
  the App Review demo account should be protected from deletion (a reviewer
  deleting it breaks the next review) is open.

## Alternatives considered

- **Let the owner delete and re-arm the `OWNER_PHONE` bootstrap**: anyone who
  later proves that number becomes owner of every client's data.
- **Revoke before the commit**: a deletion that then fails would have revoked
  Apple sign-in for an account that still exists.
- **Revoke inside the request, before answering** (this PR's first draft):
  the person waits up to ~20 s on Apple for an outcome they never see.
- **Exclude `apple-revoke:` keys inside `retryable()`**: works, but puts a
  special case in the generic ledger; a spent attempt count says the same
  thing with the ledger's own rule.
- **Delete the redeemed invite row**: the inviter's list would lose the
  "joined" entry, and the invite could look unused.
- **Lock the user `FOR UPDATE` in every write**: also works, but it would
  serialise a user's own messages and bookings against each other for no
  gain; `FOR SHARE` conflicts only with the deletion.
- **Log the revoke failure only**: a log line on Vercel ages out; the ledger
  is where every other outbound failure is visible.
- **A `RevokeAttempt` table**: an additive schema change for one row per
  deleted Apple user; the Notice row already has key, status, attempts and
  error.
- **Keep the join request and vouch notes**: they hold text the person wrote
  about themselves or to Yoyo, which the PRD says deletion removes.
- **Block the deleted identities**: a deletion is not a removal; a new sign-in
  after deletion is a new person (ADR 0040).
