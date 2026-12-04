# 0101. iOS Door 2: the join form checks the server's body rules only; a vouch card opens the confirmation screen; answered, sorted and refused answers have fixed copy

- Status: Accepted
- Date: 2026-12-03
- Deciders: iOS engineer (S7.6), orchestrator
- Related: [ux-design §4.2](../ux-design.md#42-request-to-join-secret-phrase), [ux-design §4.3](../ux-design.md#43-member-confirmation-kara-lee-says-she-knows-you), [architecture §10.4](../architecture.md#104-links), [0003](0003-secret-phrase-request-door.md), [0012](0012-one-message-thread-per-client-polling.md), [0037](0037-no-enumeration.md), [0069](0069-identical-neutral-responses.md), [0082](0082-router-held-routes-and-push-tap-ui-test.md), [0087](0087-join-request-name-rules-and-deferred-asks.md), [0094](0094-vouch-answers-once-while-confirming.md)

## Context

ux §4.2 allows the join form to check only for empty fields and the two names
being the same, so the form can never say whether a phrase or a name matched
([0037](0037-no-enumeration.md)). Since then [0087](0087-join-request-name-rules-and-deferred-asks.md)
made the server refuse a requester's name that is not a plain person name,
and every field over 60 characters, with `400 missing_fields`: a form that
checked only emptiness would send bodies the server refuses and could only
answer "check your answers". ux §4.3 puts a member's vouch ask both on a card
on Visit and on a confirmation screen, but not which one holds the form, what
a reopened link says once she has answered ([0094](0094-vouch-answers-once-while-confirming.md)
makes `answered` outrank `closed`), or how a new ask reaches a Visit tab that
is already open without polling ([0012](0012-one-message-thread-per-client-polling.md)).

## Decision

- **The join form checks what the server checks of the body alone, and
  nothing else** (`JoinForm`, tested against `parseJoinRequest`): every field
  non-empty after JavaScript's trim; phrase and members at most 60 UTF-16
  units; the requester's name passes `src/lib/personName.ts` (NFC, spaces
  collapsed, 2–60, letters, marks, `'’-. `, no domain-like period, no
  invisible fillers); the two members differ by the server's `nameTokens`.
  None of these depends on the studio's data. After a `202` the app reloads
  `/me` and shows whatever stage it says; "Request sent" is the same screen
  for every outcome. There is no phrase hint, member suggestion,
  `textContentType` or lockout message.
- **A vouch card opens the confirmation screen.** Visit shows one compact
  "Quick question" card per open ask (`GET /confirmations`) with **Answer**,
  which opens the same `.confirmation(id)` destination a push or `/m/<id>`
  link opens. The Yes/No and note form lives only on that screen.
- **The screen shows the server's state with fixed copy**: `open` → the form;
  `answered` → "You've already answered this one." with "Thanks — that helps
  Yoyo a lot."; `closed` or a state this build does not know → "Thanks — this
  one's already been sorted."; a successful answer → "Thanks — that helps
  Yoyo a lot.". A `409 already_answered` on send shows the same as
  `answered`; any other `409` shows sorted; a `404` goes to the Router's gone
  banner ([0082](0082-router-held-routes-and-push-tap-ui-test.md)); anything
  else keeps the form with the server's message (400) or a retry line. The
  member's note is never shown back.
- **Visit's cards reload on a vouch push** (`Router.vouchPings`, bumped when
  a `/confirmations/<id>` route arrives or is tapped while a client is
  active, and after an answer or a 409 on the screen), and whenever Visit
  appears. No polling.

## Consequences

- Positive: an honest typo in one's own name gets a fixable message instead
  of a dead end, and still nothing about the studio's members or phrase leaks;
  one form serves the card, the push and the link; a reopened link never
  tells a member what happened since she answered.
- Negative: the person-name rule now lives in two places; a change to
  `personName.ts` needs the same change in `PersonName` (the unit tests cite
  the server's cases). A Visit tab left open misses a new ask that arrives
  only by text until it reappears.
- Follow-ups: "Sent Mon 30 Nov" on Request sent needs the request date in an
  API response (`/me` has none). If the server ever relaxes a body rule, the
  app should relax it in the same release window or it will refuse what the
  server takes.

## Alternatives considered

- **Check only empty and identical names (ux §4.2 as written):** the server
  refuses a name with a digit or a domain-like period, and the form could not
  say why.
- **Answer inline on the Visit card:** a second copy of the form, and a tall
  card above the appointment.
- **Show the confirmation's `closed` state as "answered" or vice versa:**
  `closed` covers both "out of time" and "decided"; telling them apart, or
  telling an answered member that it was decided, leaks the other member's
  answer or Yoyo's decision ([0094](0094-vouch-answers-once-while-confirming.md)).
