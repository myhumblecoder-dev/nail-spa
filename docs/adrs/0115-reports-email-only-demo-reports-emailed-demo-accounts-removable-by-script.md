# 0115. A client's report goes to the developer by email only, the demo account's too, and a leaked demo code's accounts can be removed by the owner's script

- Status: Accepted
- Date: 2026-12-05
- Deciders: Owner (Thomas Gooch; "a client's report goes to the developer by email only", 2026-12-05), orchestrator
- Related: amends [0113](0113-reporting-is-messages-only-yoyo-moderates-removal-blocks.md) and [0114](0114-client-reports-emailed-to-the-developer.md); [0023](0023-app-review-demo-account.md), [0039](0039-block-list-hmac-identity-key.md), [0055](0055-idempotent-sends-via-notice.md), [0074](0074-removed-members-refused-by-default.md), [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md) (Q10), [architecture §5.3](../architecture.md#53-invites), [§8.6](../architecture.md#86-moderation-reporting-messages-app-store-guideline-12), [§9](../architecture.md#9-notifications), [§10.6](../architecture.md#106-distribution-and-app-review); issues #168, #171

## Context

Three gaps were left by 0113, 0114 and the demo invite script.

1. A client can only report Yoyo's own messages, so 0113's push told the
   person reported. 0114 added an email to the developer beside it. The owner
   has now ruled that the developer alone hears of a client's report.
2. 0113 and 0114 skipped every alert about the App Review demo account, the
   email included. If App Review tests Report from the demo account, nothing
   reaches anyone outside the database, and that is the case where we want
   proof that the mechanism works (issue #171).
3. `pnpm demo:invite --revoke --end-sessions` closes a leaked demo code and
   signs its accounts out, but whoever redeemed it keeps an `ACTIVE` demo
   account and can sign in again with the same Apple ID. Yoyo can't remove
   it: demo accounts are kept out of her views and `removal.ts` refuses them
   (issue #168).

## Decision

**Reports**

- **A client's report goes to the developer by email only**, at
  `SUPPORT_EMAIL`, as 0114 describes (fixed template, Notice key
  `report-email:<reportId>`, a failure never fails the report). **Yoyo is no
  longer pushed.** `reports.ts` no longer calls `notifyOwner`. The
  `owner_message_reported` event, its copy and its Notice keys stay defined
  but unused, so the Notice rows already written for it stay valid; nothing
  reads a Notice by its event.
- **Yoyo's own report stays a record only**: no push, no email.
- **The demo account's report is emailed too, marked.** The subject and the
  first line of the body say "(App Review demo account)", so the developer
  knows it is a reviewer's test. Nothing else in the template changes.
- The developer reads the email and acts within 24 hours, so the app's "We
  look at every report within a day" stays true.

**Demo accounts**

- **`pnpm demo:invite --revoke --remove-demo-accounts`** shuts every demo
  account out for good. In one transaction, under every demo account's row
  lock: each `isDemo` user that is `ACTIVE` or `PENDING` has its upcoming
  visits cancelled by `SYSTEM` (through `cancelForRemoval`, as removal does),
  becomes `REMOVED` with `removedAt`, and has its Apple `sub` and verified
  emails written to `BlockedIdentity` as HMACs under `IDENTITY_HMAC_KEY`
  (`blockEntriesFor`, the same entries removal writes). Every demo account's
  sessions and device tokens are deleted. `isDemo` is in every filter that
  selects or writes a user, so a real member or the owner can never be
  touched.
- **The block rows carry no name.** Removal stores the removed person's name
  so Yoyo's request card can flag a similar name later; a reviewer's name is
  not a removed client's, and would only make noise on her cards.
- **Only the script can do it.** Yoyo's removal (`removal.ts`) and her UI
  still refuse a demo account. The flag goes only with `--revoke`, like
  `--end-sessions`; it keeps the refusal of a local database without
  `--allow-local`.
- **Against a remote database it needs `IDENTITY_HMAC_KEY` given inline.**
  The script loads `.env.local` first, so a key not typed inline would be the
  local one, and blocks written under it would match nothing production
  checks. It reads the key before the files load and refuses without it. The
  key is never printed.
- **A removed demo account signs in like anyone removed** (0074): Apple
  sign-in finds its user, which is `REMOVED`, so it gets the neutral removed
  stage and can only delete the account; after a deletion, the block refuses
  the Apple ID.
- **A later `pnpm demo:invite` lifts no block.** The removal holds only for
  the accounts removed in that run, and only for their Apple IDs. A new code
  admits any Apple ID that was not one of them. If the next App Review
  submission's reviewer signs in with an Apple ID that was removed, they land
  on the removed screen.

## Consequences

- Positive: a report about Yoyo's words reaches someone other than Yoyo,
  and only them; Yoyo is not told that a client complained about her.
- Positive: a reviewer's test of Report produces a real email, so the
  mechanism is proven on the reviewer's own run.
- Positive: a leaked demo code can be closed completely, without Yoyo and
  without the database console.
- Negative: Yoyo no longer hears of a report at all. The developer has to
  pass on what needs her.
- Negative: if App Review reuses a removed Apple ID, the reviewer is stuck on
  the removed screen. So `--remove-demo-accounts` is for a leak, not for
  routine clean-up after a review (that is `--revoke`, and `--end-sessions`
  if wanted). After a removal, the review notes should ask for an Apple ID
  not used for this app before. Lifting a block is a database edit by the
  developer (delete the `BlockedIdentity` rows and set the user back), not
  a script flag.
- Negative: the owner must paste production's `IDENTITY_HMAC_KEY` into a
  local shell to run it. It is read, never changed (rotating it would unblock
  everyone, AGENTS.md).
- Follow-ups: the iOS `ReportUITests` that asserted the owner push should
  assert the email instead (issue #171's iOS part).

## Alternatives considered

- **Keep Yoyo's push beside the email:** the owner's ruling was email only.
- **Skip the demo account's email, as 0114 did:** then a reviewer's report
  goes nowhere a person sees. Rejected.
- **A fresh `demo:invite` lifts the blocks** (or sets removed demo accounts
  back to `ACTIVE`): whoever got the leaked code would be back in at the next
  submission, with no code needed. Rejected.
- **Remove only some demo accounts** (say, those created after a date): a
  leaker and a reviewer look the same in the data, and a partial removal
  leaves the leak open. Rejected.
- **A redeem cap on the demo code** (an additive counter): it limits how many
  get in but not who stays; it may be added later beside this.
- **Let Yoyo remove demo accounts from her UI:** they are kept out of her
  views on purpose, and the leak is the developer's problem, not hers.
  Rejected.
