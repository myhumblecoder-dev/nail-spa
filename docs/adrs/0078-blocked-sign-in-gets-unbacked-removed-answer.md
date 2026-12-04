# 0078. A blocked identity's sign-in gets the removed answer with a token that authenticates nothing

- Status: Accepted; Google identities removed, amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md)
- Date: 2026-12-01
- Deciders: Server engineer (S3.1, #9), pending orchestrator review
- Related: [architecture §2.3](../architecture.md#23-names-emails-and-apples-first-time-only), [§5.5](../architecture.md#55-removal-and-the-block-list), [0030](0030-identity-is-provider-sub-no-email-linking.md), [0037](0037-no-enumeration.md), [0039](0039-block-list-hmac-identity-key.md), [0069](0069-identical-neutral-responses.md), [0074](0074-removed-members-refused-by-default.md)

## Context

Sign-in checks the provider `sub` and email against the block list (ADR 0039).
S3.1 says a blocked identity gets `200` with `me.stage "removed"` and that **no
user is created**. But `POST /api/v1/auth/{apple,google}` answers
`{token, expires, me}`, and a session needs a user. A removed member whose
`Account` still exists (Rae in the seed) does have a user, and ADR 0074 lets
them reach `/me`, sign-out and account deletion. The two cases must look the
same to the person (ADR 0069) and must not reveal more than "removed".

## Decision

`signInWithIdentity` (`src/lib/signIn.ts`) returns `user` or `blocked`:

- Known `(provider, sub)` on a `REMOVED` user: sign in as that user with a real
  session; `/me` says `removed`, and they can sign out or delete.
- Blocked `sub` or email with no account, or on an account whose user is not
  `REMOVED` (an inconsistent state we refuse rather than admit), or an account
  on a `DELETED` tombstone: `blocked`. No user, account or session row is
  written. The route answers `200 {token, expires, me}` where `token` is 256
  random bits that are never stored, and `me` is `meDto` of an empty removed
  user (`id ""`, `name null`, `stage "removed"`).
- Only a provider-verified email is used (`email_verified` `true`, or Apple's
  string `"true"`). An unverified email is treated as absent: it is not
  stored on `User` or `Account` and is not checked against the block list.
  Otherwise anyone could claim a blocked address to probe the block list, or
  claim a member's address, get removed, and so block its real owner.

## Consequences

- Positive: the block list is never told apart from a removal by response
  shape; nothing about a blocked person is written to the database.
- Negative: the unbacked token gets `401 signed_out` on its next request, so a
  blocked person with no account sees the neutral screen, then lands back on
  sign-in when the app next calls `/me`. Only they can observe that.
- Follow-ups: the iOS app (S4.x) must render the stage from the sign-in
  response and treat a later `401` as signed out, which it does anyway.

## Alternatives considered

- **Create a `REMOVED` user for the blocked identity:** contradicts "no user
  created" and stores a new row (and possibly an email) for someone we chose
  to forget.
- **`403` for blocked identities:** a distinct status is itself the signal
  ADR 0037 forbids.
- **Return no token:** a different shape from every other sign-in.
