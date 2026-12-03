# 0105. Account API: the owner can't delete herself, deletion also takes the join request and vouch words, and the Apple revoke runs after the commit with its outcome in the Notice ledger

- Status: Accepted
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
    because another requester's card rests on it.

  Kept: depth, `invitedById`, `joinedVia`, past bookings, invites they sent
  (unusable, since redeeming needs an `ACTIVE` inviter), and every
  `BlockedIdentity` row.
- **Upcoming visits** are the ones a removal cancels (`BOOKED`, not yet
  started), cancelled by `SYSTEM` through `bookingService.cancelForRemoval`,
  the one path that releases `dayHold`. After the commit Yoyo gets the usual
  "Cancelled" push for each (`owner_booking_cancelled`, key
  `owner-booking-cancelled:<bookingId>`, the name read before it was wiped).
  The person who deleted gets no text: their number is gone.
- **Locks**: deletion takes the phone-claim advisory lock (`CLAIM_LOCK`, the
  one `claimVerifiedPhone` takes) and then the user's row lock, so a link
  either finishes first or finds the number free afterwards.
- **Apple revoke runs after the commit**, only for a person with an Apple
  `Account`, through a new provider seam (`getProviders().appleRevoke`,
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
  code can't be reused). An Apple user deleting without a code (the website)
  is recorded as `failed` / `no_code`.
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
  survives in a request or a vouch note; a revoke failure shows in the ledger
  (and in `retryable()`, the health check's list) instead of only a log line.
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
- **Log the revoke failure only**: a log line on Vercel ages out; the ledger
  is where every other outbound failure is visible.
- **A `RevokeAttempt` table**: an additive schema change for one row per
  deleted Apple user; the Notice row already has key, status, attempts and
  error.
- **Keep the join request and vouch notes**: they hold text the person wrote
  about themselves or to Yoyo, which the PRD says deletion removes.
- **Block the deleted identities**: a deletion is not a removal; a new sign-in
  after deletion is a new person (ADR 0040).
