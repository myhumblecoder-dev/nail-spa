# 0006. Pause booking after two no-shows until the owner clears it

- Status: Accepted
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [PRD §5](../PRD.md#5-booking-rules), [architecture §5.2](../architecture.md#52-booking), [ux-design §5](../ux-design.md#5-states)

## Context

With one client a day, a no-show costs Yoyo the whole day. She needs a
consequence that does not require a confrontation, and a way to forgive.

## Decision

- Yoyo marks a booking `NO_SHOW`; `noShowCount` increments. At `noShowLimit`
  (default 2, owner-editable) `bookingPaused` becomes true.
- A paused client sees "Booking is paused on your account. Message Yoyo and
  she'll sort it out." with a Message Yoyo button; no other explanation.
- Only the owner clears the pause (`POST owner/clients/[id]/clear-pause`).
  Clearing is a separate owner action that resets **both** `noShowCount` (to 0)
  and `bookingPaused` (to false): a fresh start, not a one-miss probation.
- The counting rule is the pure function `applyNoShow` in `src/lib/booking.ts`;
  clearing never goes through it.

## Consequences

- Positive: automatic, polite, reversible; Yoyo keeps the final say.
- Negative: one more owner action to remember.
- Negative: a client who has been cleared can miss twice more before the next
  pause.
- Follow-ups: the clear-pause route needs a test that both fields reset. PRD
  open question 4 (pause vs note) may revisit the rule.

## Alternatives considered

- **Clearing keeps the count** (one more miss re-pauses at once): felt like
  probation; Yoyo forgives fully or removes.

- **Automatic removal:** too harsh for a friend-of-a-friend studio.
- **Deposits / no-show fees:** needs in-app payments, a non-goal ([0008](0008-payment-in-person-venmo-link.md)).
- **A note only:** leaves Yoyo to police it by hand.
