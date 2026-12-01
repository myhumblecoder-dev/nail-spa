# Nail Spa — Product Requirements

**Owner:** BotGuild AI LLC · **First customer:** Yoyo (home nail studio) · **Status:** v1 planning, 2026-11-30

Living spec with the same content, for discussion with Yoyo: https://claude.ai/artifact/6cBZAy4XMnUHfSETvwWVye

## 1. Summary

Nail Spa is an invite-only booking app for a one-chair home nail studio. Clients join only through people Yoyo already trusts. They book one appointment per day in a 9am–2pm window, pick a service from a short menu, and pay Yoyo in person. Yoyo runs everything from an iOS app. An AI assistant prepares her decisions (summarising join requests, daily briefings); **it never decides anything itself.**

Simple is best. Every feature below should be the simplest thing that works.

## 2. Users

| User | Description | Main surfaces |
|---|---|---|
| **Owner (Yoyo)** | Runs the studio. Approves people, manages her calendar, menu and settings. | iOS app (owner mode) |
| **Level-1 client** | Yoyo's own friend. Can book and can invite friends. | iOS app or website |
| **Level-2 client** | Invited by a level-1 client, or an approved stranger request. Can book; cannot invite. | iOS app or website |
| **Requester** | Signed in but not yet admitted. Can only submit a join request. | Website or iOS app |

## 3. Goals and non-goals

**Goals**
- Nobody books without being vouched for by someone Yoyo trusts, within two steps of her.
- Booking takes under a minute: pick a day, a time, a service, confirm.
- Yoyo never has to manually check a stranger's references; the app does the legwork and shows her one card.
- The house address is revealed only to confirmed clients, only the day before, and only by text (never in the app or on the website).

**Non-goals (v1)**
- Taking payments in the app (payment is in person; the app only links to Venmo and logs paid/unpaid).
- Multiple staff, multiple chairs, or more than one client per day.
- Android native app (Android clients use the website).
- Public listing, discovery, reviews, marketing.
- Clients chatting with the AI. Client messages go to Yoyo.

## 4. Membership rules

### 4.1 Invite tree
- Owner = depth 0. Owner can add level-1 friends directly (invite).
- Level-1 (depth 1) members can invite; invitees become level-2 (depth 2).
- Level-2 members cannot invite. **Maximum depth is 2.**
- Every member permanently records **who invited them** (`invitedBy`), visible only to the owner.
- No invite quota in v1 (setting can be added later).

### 4.2 Door 1 — Invite
1. A member who can invite enters a friend's name and **mobile number** (required; no email invites in v1).
2. The app texts a single-use link to that number, and also offers it once to the inviter's share sheet. It expires after **7 days** (setting) and only works for someone who verifies that same number.
3. The friend opens the link, signs in with Apple or Google, verifies their mobile number, accepts the terms, and is admitted at the inviter's depth + 1.

### 4.3 Door 2 — Request with the secret phrase
1. Anyone can sign in. A signed-in, non-admitted user can open "Request to join".
2. They enter the **secret phrase** (default `babycakes`, changeable by Yoyo), their name, and **two existing members who know them**.
3. The response never reveals whether a phrase or a name matched (no enumeration). Wrong phrases are rate limited, silently: the answer is always "request received". Requests with a wrong phrase or from a blocked identity never reach members or Yoyo.
4. The app privately matches the two names to members (fuzzy match in code; an ambiguous name counts as no match) and asks each matched member: "Kara Lee says she knows you. Is that right?" (Yes / No, optional note).
5. When both have answered, or after 48 hours, Yoyo gets a **summary card** (AI-written): who confirmed, who said no or didn't answer, any block-list or similar-name warnings.
6. Yoyo taps Approve or Decline. Approved requesters join at **depth 2** (cannot invite); their "invited by" is the first member who confirmed, shown to Yoyo as "via request (confirmed by Kara)". Declined requesters get a polite, neutral message. Declining does not block anyone.

### 4.4 Removing and blocking
- Yoyo can remove any client. Their upcoming bookings are cancelled, they get a neutral message, and their phone, email and sign-in identities are **blocked permanently** (survives account deletion).
- Later sign-ups or requests matching a blocked identity are refused with the same neutral message as a decline; similar names are flagged on the summary card.
- Removing someone does **not** affect the member who invited them.

### 4.5 Private notes
- Yoyo can keep private notes on any client. Never visible to clients or inviters.

## 5. Booking rules

| Rule | Default | Owner can change |
|---|---|---|
| Clients per day | 1 | No |
| Working window | 9:00–14:00, every day | Yes |
| Start times | Every 30 minutes; the service must **end** by 14:00 | Step: yes |
| Booking window | From tomorrow up to 28 days ahead; today is never bookable | Days: yes |
| Upcoming bookings per client | 1 at a time | Yes |
| No-shows | After 2, booking is paused until Yoyo clears it (clearing resets the count) | Yes |
| Days off | Yoyo closes any day or range | — |

- Clients can change the time/day or cancel their upcoming booking up to the day before; on the day itself they message Yoyo. No minimum-notice or evening cut-off in v1 (a longer cancellation cut-off is a possible later setting, once Yoyo's terms say so).
- Yoyo can cancel, mark completed, mark no-show, mark paid.
- One-client-per-day is enforced by the database, not only the UI.

## 6. Services and payment
- A short menu: name, price, duration, active flag, order. Yoyo edits it.
- Booking copies the price onto the booking.
- After an appointment the client sees a **"Pay Yoyo on Venmo"** link with the amount filled in. Yoyo marks paid; an end-of-day push to Yoyo at 6pm asks about unpaid visits.

## 7. Accounts, sign-in and terms
- Sign in with **Apple** or **Google** (both on web and iOS; Apple must be offered on iOS whenever Google is).
- On first sign-in: verify a **mobile number** by text code (required), then accept **terms** (Yoyo's studio terms + BotGuild AI LLC platform terms and privacy policy). Acceptance time and version are stored; a new terms version re-asks at next sign-in.
- Clients can update name and phone (phone change re-verifies) and **delete their account** in-app (App Store requirement). Deletion cancels upcoming bookings and removes personal data, except block-list entries.

## 8. Communication
- **Text messages (Twilio):** phone verification codes, invite links (no email in v1), booking confirmations, day-before reminder (with address), cancellations, join-request confirmations to members.
- **Push (APNs):** owner alerts (new request card ready, new booking, cancellation, new message) and iPhone client reminders. Tapping a notification opens the matching screen.
- **Messages:** one thread per client with Yoyo, in-app on both web and iOS. Yoyo replies from her iOS app.
- **Daily briefing** to Yoyo the evening before: tomorrow's client, time, service, and her notes (appended as written; notes are never sent to the AI).

## 9. AI assistant (Claude)
Allowed:
- Write the join-request summary card over facts computed in code (name matching itself is plain code, not AI).
- Narrate the daily briefing's schedule facts. Yoyo's private notes are never sent to the AI.

Not allowed:
- Admitting, declining, removing, or booking anything on its own.
- Talking to clients directly.

Spending is capped per calendar month, studio time (pattern from Roughly). Client data sent to the model is the minimum needed; the privacy policy says so.

## 10. Privacy and safety
- Address only in the day-before reminder text of a confirmed booking (and to the owner). Never shown in the app or on the website.
- No member-name or phrase enumeration on the request page.
- Invites single-use, expiring, stored hashed.
- Owner-only data (notes, invite tree, request cards) never served to client routes.
- Preview deployments use a separate database from production.

## 11. Platforms
- **iOS app (SwiftUI):** owner mode for Yoyo; client mode for iPhone clients. One app, role decided by the server.
- **Website (Next.js):** client booking, invites, join requests, account. Works on any phone.
- **Backend:** Next.js API routes on Vercel, Postgres via Prisma.
- Built on the patterns of BotGuild's existing app Roughly (`../nutrition-coach`).

## 12. Success measures (first 3 months)
- Yoyo approves or declines every request from one card, without texting anyone to check.
- Zero bookings by people outside the trust rules.
- Booking flow median under 60 seconds.
- No-show rate visible to Yoyo; fewer than 1 per month.

## 13. Release plan
1. **M1 — Foundation:** repo, CI, database, sign-in, phone verification, terms.
2. **M2 — Membership:** invites, join requests, approvals, blocking, notes.
3. **M3 — Booking:** services, calendar, book/change/cancel, owner calendar, no-shows, payments log.
4. **M4 — Communication:** messages, reminders, push, daily briefing.
5. **M5 — Launch:** website live, Yoyo's app via TestFlight, then App Store.

## 14. Open questions for Yoyo
1. The service menu: names, prices, durations.
2. Terms: cancellation notice, no-shows, late arrivals, health/allergies, photos of her work.
3. One upcoming booking per client, or two for regulars?
4. Pause after 2 no-shows, or only a note?
5. Site name and web address.
6. House details for the reminder (parking, which door, pets).
7. The starting list of level-1 friends.

## Appendix — prior art
No mainstream booking app offers referral-gated booking. Jane App and MyTime can restrict booking to known clients. Vouching membership elsewhere (Blinkenshell's two vouches, Soho House proposals with committee approval, Lobste.rs invite tree, Handmade Cities' in-person tiers) matches our rules. Known failure: invites leak and get sold (Gmail, Clubhouse); our single-use, number-bound invites and owner approval address it. Full notes and sources are in the spec doc.
