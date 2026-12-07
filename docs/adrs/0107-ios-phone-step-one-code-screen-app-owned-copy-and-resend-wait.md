# 0107. iOS phone and terms steps: one code screen for every number, refusal copy owned by the app, and a resend wait that stays inside the server's limits

- Status: Phone step superseded by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md); refusal copy and `terms_changed` parts stand
- Date: 2026-12-03
- Deciders: iOS engineer (S4.4), orchestrator
- Related: [ux-design §6.3](../ux-design.md#63-rule-refusals-and-errors-in-app), [architecture §4](../architecture.md#4-api-surface), [§8.1](../architecture.md#81-rate-limits-postgres-fixed-windows-srclibratelimitts), [0032](0032-admission-stage-computed-server-side.md), [0033](0033-phone-verification-required.md), [0034](0034-versioned-terms-acceptance.md), [0037](0037-no-enumeration.md), [0038](0038-rate-limits-in-postgres.md), [0069](0069-identical-neutral-responses.md), [0086](0086-phone-step-outcomes-and-attempt-limits.md), [0104](0104-twilio-rest-providers-build-check-and-stop-settles.md)

## Context

The phone step is the first thing a new person does in the app, and the
place the app could leak most: `phone/start` answers `{sent: true}` for
every well-formed number ([0037](0037-no-enumeration.md)), but a client that
words its screens from the server's messages, or reacts to the number, could
still tell a stranger's number from a member's or a blocked one. ux §6.3 has
copy for a wrong code, an expired one and a number in use, but none for the
one `429 too_many_codes` every send and guess limit answers with
([0086](0086-phone-step-outcomes-and-attempt-limits.md)), nor for terms that
change while on screen (`409 terms_changed`). The issue asks for "Send a new
one" after 30 s; the server allows only three sends to a number per ten
minutes ([architecture §8.1](../architecture.md#81-rate-limits-postgres-fixed-windows-srclibratelimitts)),
so a bare 30 s wait walks an honest person into a refusal on the third
resend.

## Decision

- **One code screen for every number.** "We sent a code" follows any `2xx`
  from `phone/start`; its content is the typed number and nothing else. What
  happens to a removed or blocked number is the server's, after the code is
  approved, shown by the stage (`removed` → the neutral screen,
  [0069](0069-identical-neutral-responses.md)). The UI test sends a code to
  Rae's blocked number and compares the screen with Nina's.
- **The app owns the refusal copy, in one file** (`ios/NailSpa/Copy/ErrorCopy.swift`),
  keyed by the `error` code: `bad_code`, `code_expired`, `too_many_codes`,
  `phone_in_use`, `phone_unavailable`, `bad_phone`, `bad_name`,
  `terms_changed`. A code this build does not know shows the server's
  `message`, else "Something went wrong on our side. Please try again." The
  server's message for a known code is not shown, so wording cannot change
  with a server deploy. New lines, added to ux §6.3: "That's a lot of tries.
  Please wait a while and try again." (one line for every limit, sends and
  guesses alike); "That code has expired." with a **Send a new one** button;
  "The terms were just updated. Please read them again." `phone_in_use`
  reads "Message us if that's wrong." until the app has a support address to
  put in ux's `{support}`.
- **The resend wait** (`ResendCooldown`): "Send a new one" opens 30 s after
  each send to that number; a fourth send to one number waits until the
  first of the last three is ten minutes old; a `429` on a *send* holds
  every number for ten minutes (it may be the per-user or per-IP bucket). A
  `429` on a *guess* holds nothing. That 429 is either Twilio's per-code
  attempt cap, which a new code clears, or the server's own
  `phone-check:user:<id>:phone:<hmac>` bucket (5 per 10 minutes), which it
  does not: guesses stay refused until that window passes. Both answer
  `too_many_codes`, so the app cannot tell them apart and leaves sending to
  its own limits.
  Going back to the same number within its wait shows the code screen again
  without a send: the code already sent still works. The server's limits
  stay the authority; these only keep the app from asking for a refusal it
  can predict.
- **Every step reloads `/me`** ([0032](0032-admission-stage-computed-server-side.md)).
  An approved code stores the reply's `token` first when there is one (an
  account link, [0031](0031-verified-phone-links-providers.md)); terms are
  accepted at the version on screen, and a `409 terms_changed` reloads the
  newer text instead of accepting anything
  ([0034](0034-versioned-terms-acceptance.md)). The name and number are
  checked on the phone with the server's own rules (`PersonName`,
  `PhoneFormatter` against `usPhone`) before a code is sent, so nobody is
  texted a code only to have the name refused at the check.

## Consequences

- Positive: no screen or line on the phone step varies with whose number
  was typed; the copy is tested in one place; an honest person never meets
  the per-number limit by tapping resend.
- Negative: the app's ten-minute window mirrors a server constant
  (`phone-start:phone:<hmac>`, 3 per 10 minutes). If the server changes it,
  the app is only out of step (a refusal it could have predicted, or a wait
  that is longer than needed), never wrong: the server still decides. The
  server's fixed windows and the app's sliding one differ at the edges.
- Follow-ups: replace "Message us if that's wrong." with ux's `{support}`
  once the studio has a support address the app can show. Revisit the wait
  if architecture §8.1's phone-start limits change.

## Alternatives considered

- **Show the server's `message` for every refusal:** the copy would then
  change with a server deploy and could not be tested in the app; ux owns
  the wording.
- **A bare 30 s wait and let the server's `429` speak:** the third resend
  within ten minutes is refused every time, which reads as the app failing.
- **Hide "Send a new one" after a `429` on a guess too:** after Twilio's
  attempt cap the only way forward is a new code. (After the server's own
  guess bucket a new code does not help until its window passes, but the
  app cannot tell which limit answered.)
