# 0116. Deleting an account re-runs Apple's sheet as the second confirmation, goes ahead without a code if Apple fails, and is offered on every screen

- Status: Accepted
- Date: 2026-12-05
- Deciders: ios-engineer (S12.3, #52), orchestrator
- Amends: [0041](0041-apple-token-revocation-on-deletion.md) (its "the user sees no extra step"; the rest stands)
- Related: [0040](0040-account-deletion-tombstone.md), [0069](0069-identical-neutral-responses.md), [0074](0074-removed-members-refused-by-default.md), [0105](0105-account-api-deletion-details-and-apple-revoke-ledger.md), [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md), [architecture §10.5](../architecture.md#105-account-deletion-privacy), [ux-design §4.8](../ux-design.md#48-account-deletion-client)

## Context

ADR 0041 has the app send a fresh Sign in with Apple `authorizationCode`
with the delete request so the server can revoke Apple's tokens, and says
the user sees no extra step. A code is single-use and lives about five
minutes, so the one from sign-in is almost always spent or stale by the time
anyone deletes. Roughly learnt this: only a new authorization gives a
code the server can exchange, and getting one means showing Apple's sheet.
ADR 0105 already lets the server delete without a code (recorded as
`no_code`). And until now the only Delete account was on the Account tab,
which a removed, declined, waiting or onboarding person never sees, though
any of them may delete (ADR 0105) and App Review asks that every account
made in the app can be deleted in it (guideline 5.1.1(v)).

## Decision

- **Apple's sheet is the second confirmation.** Account › Delete account
  opens the question (ux-design §4.8) with **Delete account** / **Keep my
  account**. **Delete account** runs Apple's sheet again (no scopes) for a
  fresh `authorizationCode`, then sends `DELETE /api/v1/me {confirm:
  "DELETE", appleAuthorizationCode}`. This is the one extra step, and it
  replaces ADR 0041's "the user sees no extra step". Closing the sheet
  deletes nothing.
- **Apple failing does not block deletion.** If the sheet fails or Apple is
  unavailable (no Apple ID on the device, offline), the app deletes anyway,
  with this launch's sign-in code if it has one, else without a code. The
  server deletes either way and records the revoke as `failed` / `no_code`
  (ADR 0105).
- **Offered on every screen.** Besides the Account tab, every stage screen
  without tabs (terms, the join form, request sent, and the closed screen
  that declined, removed and blocked people all see) has a **Delete
  account** link to the same question. It is on all of them alike, so the
  closed screen still says nothing about which case a person is (ADR 0069).
- Unchanged: the app forgets the session, the saved push token and any
  address only on the server's `200`; the owner can't delete (ADR 0105),
  and her Settings say so instead of offering the button.

## Consequences

- Positive: the server gets a code it can actually exchange, so Apple's
  tokens are revoked as Apple expects; a mistaken tap on Delete account has a
  second, system-level way back.
- Positive: nobody is stuck with an account they can't delete: removed and
  waiting people included, and Apple being down never stops it.
- Negative: one more sheet in the delete flow, against ADR 0041's intent.
- Negative: a delete without a code leaves Apple's grant in place; the
  person can remove it in their Apple ID settings (ADR 0105).
- Follow-ups: the real sheet is only exercised on a device or TestFlight;
  UI tests use the Debug stand-in a `-DevAppleIdentityToken` launch gets.

## Alternatives considered

- **Send the code kept from sign-in** (no extra step, as ADR 0041 hoped):
  stale after five minutes, and gone after a relaunch, so the revoke would
  almost always fail. Kept only as the fallback when Apple fails.
- **Refuse to delete when Apple can't give a code**: lets Apple's
  availability decide whether someone can delete their data. Rejected.
- **Delete account only on the Account tab**: removed and waiting people
  could never delete. Rejected.
- **Only on the closed screen**: people waiting on a request or at the terms
  also have accounts; one rule for every screen without tabs is simpler.
