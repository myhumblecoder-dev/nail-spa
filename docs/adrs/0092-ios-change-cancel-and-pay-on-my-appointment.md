# 0092. Change, cancel and pay on My appointment: the server's flags decide, the visit day shows Message Yoyo, the pause is on /me

- Status: Accepted
- Date: 2026-12-01
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [0007](0007-today-is-not-bookable.md), [0046](0046-booking-snapshots-service.md), [0068](0068-address-never-shown-in-app.md), [ux-design §4.5](../ux-design.md#45-change--cancel), [ux-design §4.9](../ux-design.md#49-venmo-pay-link), issue #38 (S9.7), issue #108

## Context

S9.7 gives iPhone clients Change, Cancel, past visits and a Venmo pay card.
The server already decides who may change a visit (`canChange`, ADR 0007)
and when a visit is owed (`canPay`). ux §4.5 kept Change and Cancel on the
visit day and showed the "message Yoyo" text only on a tap; issue #38's
scenario replaces them outright. The app learned about a no-show pause only
from a refused booking, which the owner ruled was too late (comment on #38).

## Decision

- **The server's flags decide.** The card offers Change and Cancel only when
  `canChange` is true, and the pay card only when `canPay` is true. The app
  does no date maths for either.
- **On the visit day, Change and Cancel are replaced** (not merely
  intercepted) by "It's your visit day, so please message {owner} to change
  it." and **Message {owner}**. This supersedes the "buttons stay, tapping
  shows…" line of ux §4.5, which is updated.
- **`GET /me` carries `bookingPaused`**, the caller's own yes/no (additive).
  `noShowCount` stays owner-only. The app shows the paused notice on My
  appointment and opens Book in the paused state. An older server without the
  field falls back to learning it from a `booking_paused` refusal.
- **Change is the Book sheet with the visit excluded** (`excludeBookingId`),
  prefilled with its day, time and service, submitting **Move my visit** as a
  `PATCH`. The service is matched to the menu by name, since the booking
  carries a snapshot and not a service id. The `PATCH` leaves `serviceId` out
  unless the client picked a different service, so a pure move keeps the
  price it was booked at (ADR 0046).
- **Venmo:** the app opens `venmo://paycharge?…&amount=<snapshot price>` and,
  if no app takes it, `https://venmo.com/<handle>`. It tries the URL instead
  of asking `canOpenURL`, so Info.plist declares no queried schemes. No
  handle, no button.
- **Past visits** list what happened or was missed: date, service, price and
  Paid, Unpaid or Missed. Cancelled bookings are left out; they were never
  visits, and a client who moves dates often would otherwise see a list of
  cancellations.
- **Add to Calendar** uses the system event editor (`EKEventEditViewController`),
  which since iOS 17 needs no calendar permission: no usage string, and the app
  never reads the calendar. The event has the service, studio name and studio-zone
  time, and no location (ADR 0068).

## Consequences

- Positive: no phone-side rule to drift from the server; a paused client
  learns it before tapping through the calendar; no new permission prompts or
  Info.plist keys.
- Negative: a renamed service isn't preselected when changing, and the client
  must pick it again (which re-prices the visit at today's menu price).
- Negative: past visits show "Missed" for a no-show; if Yoyo finds that word
  too blunt, it is one string in `PastVisitWord`.
- Follow-ups: "Paid — thank you!" for the rest of the day after Yoyo marks it
  paid (ux §4.9) needs a paid-at date in the DTO; until then the card simply
  disappears and the visit reads "Paid" in past visits.

## Alternatives considered

- **Keep the buttons on the visit day and explain on tap (ux §4.5 as
  written):** a button that never works is a dead end; the issue's scenario
  asked for the replacement.
- **A service id in the booking DTO for prefill:** a schema-visible change for
  one convenience; the name match covers every case but a renamed service.
- **`LSApplicationQueriesSchemes` + `canOpenURL` for Venmo:** an extra plist
  key for the same outcome as trying the URL.
- **`EKEventStore.requestWriteOnlyAccessToEvents`:** a permission prompt and
  usage string for something the system editor does without one.
