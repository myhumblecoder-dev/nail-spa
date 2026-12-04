# 0090. Invites: redeem in one locked transaction, only while the inviter is a member; no text to removed or blocked numbers

- Status: Accepted; no phone match at redeem (first redeemer wins) and no invite text, amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md)
- Date: 2026-12-01
- Deciders: Orchestrator (S6.1, with the S7.1 and S8.1 review findings)
- Related: [architecture §4](../architecture.md#4-api-surface), [architecture §5.3](../architecture.md#53-invites), [0002](0002-invite-only-trust-tree-depth-2.md), [0009](0009-invites-bound-to-mobile-number-no-email.md), [0037](0037-no-enumeration.md), [0047](0047-invite-codes-hashed-single-use.md), [0074](0074-removed-members-refused-by-default.md)

## Context

[0047](0047-invite-codes-hashed-single-use.md) describes redemption as one
conditional update on the invite. That cannot also check the redeemer: an
invite sent to an existing client's number must never move them in the tree,
so the user row must be updated only while `PENDING`, and a single
`updateMany` cannot condition on two rows. Two review findings add to it: a
member Yoyo removed must not still be able to bring a friend in through an
invite they sent earlier (S8.1), and any user-typed text quoted in an SMS must
not be able to turn it into a different message (S7.1). [0037](0037-no-enumeration.md)
already says inviting an existing client answers the same and sends nothing;
it does not say what happens for a removed member's or a blocked number.

## Decision

- **Redeem is one interactive transaction** (`src/lib/invites.ts`): read the
  invite by `codeHash` and require `toPhone` = the caller's verified phone;
  lock the inviter `FOR SHARE` *while* `status = 'ACTIVE'` (and depth < 2);
  claim the invite with 0047's conditional update (`usedAt IS NULL`, not
  revoked, not expired); admit the user with `updateMany … WHERE status =
  'PENDING' AND phone = toPhone`. If any step finds nothing, the whole
  transaction rolls back. A `P2002` on `usedById` (the same person winning
  another invite at the same moment) is the same refusal.
- **Admission through an invite ends the person's join request** (owner
  ruling, review of PR #106). In the same transaction, after the admit, their
  `JoinRequest` is deleted whatever its status, and its confirmations go with
  it (`onDelete: Cascade`). A member's vouch link then resolves to the generic
  not-found, and no card reaches Yoyo. FILTERED and DECLINED rows are deleted
  too, not left behind: the cron would otherwise decline a FILTERED row on its
  clock and text "declined" to someone who is now a member, and a DECLINED row
  is no use once its requester is a member. The invite is a separate door, so
  **a declined requester can still be admitted by an invite** sent to their
  verified number. "One request per account, ever" still holds while they are
  not a member.
- **An invite works only while its inviter is ACTIVE.** Preview answers
  `{valid:false}` and redeem `403 invite_not_valid` once the inviter is
  removed or deleted. The `FOR SHARE` lock means a removal that commits while
  a redeem waits wins; a redeem that commits first stands (the friend was
  admitted before the removal).
- **The caller's stage decides first.** A removed or deleted redeemer gets
  the neutral `invite_not_valid` (at the route, a removed member is already
  refused `403 forbidden` by `requireSignedIn`, [0074](0074-removed-members-refused-by-default.md));
  no verified phone → `409 needs_phone`; terms not current → `409 needs_terms`;
  an ACTIVE member → `200` no-op, invite left unused. Success and the no-op
  both answer `200 {stage, me}` (`me` is `meDto`, so the next screen renders
  at once).
- **No invite text to a number that is a member, a removed member, or
  blocked.** The invite row is still created and the response is the same
  `201 {invite, link}`; only a number that is new here, or whose owner is
  still `PENDING`, is texted. **Both the lookup and the send run after the
  response** (`after()` in the route, `sendInviteText`), so every invite does
  the same work before answering and neither a lookup nor a provider's latency
  shows whose number it is (review of PR #106).
- **Names in the invite text are text-safe.** The invitee name must pass
  `src/lib/personName.ts` (letters, marks, spaces, `'’-.`, 2–60, no digits,
  links or line breaks) or the request is `400 bad_name`. The text names the
  inviter by first name only, re-checked with the same rule at send time; a
  stored name that fails it (one saved before the rule) is sent as
  "A friend". The phone step's name uses the same rule with a 1-character
  minimum.
- `POST /invites/preview`: a body without a string `code` is `400
  invalid_body`; over `invite-preview:ip` (30/h) it is `429
  too_many_requests`. Neither depends on the code, so neither is an oracle.

## Consequences

- Positive: a forwarded, raced, or removed-inviter invite admits nobody;
  an existing client's place in the tree cannot be rewritten; a friend's
  invite never reaches someone Yoyo removed or blocked; no typed name can put
  a link or a second message into a text in the studio's voice.
- Negative: a removed member's outstanding invites go dead without the
  invitee being told why (they see the one generic message). An inviter whose
  old stored name fails the rule is "A friend" in texts until they re-enter it.
- Follow-ups: the S8.1 removal flow may also revoke the removed member's
  unused invites so their list reads `revoked`; this ADR does not depend on
  it. The S7 approve and cron transactions should still act only on a request
  that exists and a requester `WHERE status = 'PENDING'`: one racing a redeem
  may find the request already deleted, and must then do nothing.
- Negative: a vouch a member already gave for that request is discarded
  with it. The member's link reads as not found, which is the right outcome
  now that the person is in.

## Alternatives considered

- **One `updateMany` on the invite only (0047 as written):** cannot keep an
  ACTIVE member's depth and inviter unchanged.
- **Check the inviter with a plain read:** a removal committing between the
  read and the claim would still let the friend in.
- **Text the removed or blocked number anyway:** reaches someone Yoyo chose
  to cut off, in the studio's voice.
- **Refuse unsafe inviter names at send time with an error:** the inviter
  could not fix it from the invite screen; falling back keeps the invite
  working.
