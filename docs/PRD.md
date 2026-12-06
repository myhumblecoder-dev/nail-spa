# Yo Candy Nails — Product Requirements

**Developer:** Thomas Gooch · **First customer:** Yoyo (home nail studio) · **Status:** v1 planning, 2026-11-30; iPhone only, Apple sign-in only, no phone numbers or SMS per [ADR 0110](adrs/0110-iphone-only-apple-sign-in-no-phone-no-sms.md), 2026-12-04; deterministic, no AI, per [ADR 0111](adrs/0111-deterministic-only-no-ai.md), 2026-12-04

> This file describes the target state after ADR 0110. The code catches up PR by PR; until a PR lands, its part still works the old way.

Living spec with the same content, for discussion with Yoyo: https://claude.ai/artifact/6cBZAy4XMnUHfSETvwWVye

## 1. Summary

Yo Candy Nails is an invite-only booking app for a one-chair home nail studio. Clients join only through people Yoyo already trusts, and everyone uses the iPhone app. They book one appointment per day in a 9am–2pm window, pick a service from a short menu, and pay Yoyo in person. Yoyo runs everything from an iOS app. The app prepares her decisions (summarising join requests, daily briefings) in fixed wording, with no AI; **it never decides anything itself.**

Simple is best. Every feature below should be the simplest thing that works.

## 2. Users

| User | Description | Main surfaces |
|---|---|---|
| **Owner (Yoyo)** | Runs the studio. Approves people, manages her calendar, menu and settings. | iOS app (owner mode) |
| **Level-1 client** | Yoyo's own friend. Can book and can invite friends. | iOS app |
| **Level-2 client** | Invited by a level-1 client, or an approved stranger request. Can book; cannot invite. | iOS app |
| **Requester** | Signed in but not yet admitted. Can only submit a join request. | iOS app |

Per ADR 0110, every user needs an iPhone. The website is only the App Store landing page, the legal pages and the "Get the app" page that an invite link opens without the app (§11).

## 3. Goals and non-goals

**Goals**
- Nobody books without being vouched for by someone Yoyo trusts, within two steps of her.
- Booking takes under a minute: pick a day, a time, a service, confirm.
- Yoyo never has to manually check a stranger's references; the app does the legwork and shows her one card.
- The house address is shown only to a confirmed client, only in the app, and only from 17:00 the day before the visit until the end of the visit day (per ADR 0110). It is never in a notification, a calendar entry or on the website.

**Non-goals (v1)**
- Taking payments in the app (payment is in person; the app only links to Venmo and logs paid/unpaid).
- Multiple staff, multiple chairs, or more than one client per day.
- Android, or any client other than the iPhone app (per ADR 0110). There is no web booking, joining or account.
- Phone numbers and text messages (per ADR 0110). Nobody gives a phone number, and every notification is a push with an in-app record.
- Public listing, discovery, reviews, marketing.
- AI of any kind (per ADR 0111): no model writes, reads or decides anything, and clients can't chat with one. Client messages go to Yoyo.

## 4. Membership rules

### 4.1 Invite tree
- Owner = depth 0. Owner can add level-1 friends directly (invite).
- Level-1 (depth 1) members can invite; invitees become level-2 (depth 2).
- Level-2 members cannot invite. **Maximum depth is 2.**
- Every member permanently records **who invited them** (`invitedBy`), visible only to the owner.
- No invite quota in v1 (setting can be added later).

### 4.2 Door 1 — Invite

*Per ADR 0110.*
1. A member who can invite types who it's for ("Who's this for?": a name for their own list) and taps **Create link**.
2. The app opens the iOS share sheet with a **single-use link**, and the inviter sends it however they like (Messages, WhatsApp, in person). The studio sends nothing. The link expires after **7 days** (setting) and can be revoked from the Invite tab.
3. The friend opens the link, gets the app if they need to, signs in with Apple, accepts the terms, and is admitted at the inviter's depth + 1. **Whoever redeems the link first gets in**; after that it stops working.
4. Yoyo gets a notification naming the new member and who invited them ("New member: Lee, via Kara"), so a forwarded link is noticed early.

### 4.3 Door 2 — Request with the secret phrase
1. Anyone with an iPhone can sign in with Apple. A signed-in, non-admitted user who has accepted the terms can open "Request to join".
2. They enter the **secret phrase** (default `babycakes`, changeable by Yoyo), their name, and **two existing members who know them**.
3. The response never reveals whether a phrase or a name matched (no enumeration). Wrong phrases are rate limited, silently: the answer is always "request received". Requests with a wrong phrase or from a blocked identity never reach members or Yoyo.
4. The app privately matches the two names to members (fuzzy match in code; an ambiguous name counts as no match) and asks each matched member in the app, with a notification: "Kara Lee says she knows you. Is that right?" (Yes / No, optional note).
5. When both have answered, or after 48 hours, Yoyo gets a **summary card** (fixed wording, per ADR 0111): who confirmed, who said no or didn't answer, any block-list or similar-name warnings.
6. Yoyo taps Approve or Decline. Approved requesters join at **depth 2** (cannot invite); their "invited by" is the first member who confirmed, shown to Yoyo as "via request (confirmed by Kara)". Declined requesters see a polite, neutral screen in the app. Declining does not block anyone.

### 4.4 Removing and blocking

*Per ADR 0110.*
- Yoyo can remove any client. Their upcoming bookings are cancelled, the app shows them a neutral screen, and their Apple sign-in and email are **blocked permanently** (survives account deletion).
- Later sign-ins or requests matching a blocked identity are refused with the same neutral screen as a decline; similar names are flagged on the summary card.
- Removing someone does **not** affect the member who invited them.
- Accepted risk: a removed person could come back with a new Apple ID. For a pool of close friends and their acquaintances, Yoyo accepts this; she sees every new member and who brought them in.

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

*Per ADR 0110.*
- **Sign in with Apple** only, in the iOS app. No Google, no web sign-in, no phone number.
- On first sign-in: accept the **terms** (Yoyo's studio terms + the app's platform terms and privacy policy, which name Thomas Gooch as the developer and operator). The name comes from Apple at first sign-in; if Apple doesn't give one, the terms screen asks for it (required, prefilled with any name we already hold). The "Who's this for?" label on an invite is only the inviter's label and never becomes the member's name. Acceptance time and version are stored; a new terms version re-asks at next sign-in.
- Yoyo becomes the owner by signing in with the Apple ID whose email the studio was set up with.
- Clients can update their name and **delete their account** in-app (App Store requirement). Deletion cancels upcoming bookings and removes personal data, except block-list entries.

## 8. Communication

*Per ADR 0110.*
- **No text messages and no email to users; a client's report is emailed to the developer ([ADR 0114](adrs/0114-client-reports-emailed-to-the-developer.md)).** Invite links are shared by the inviter from the iOS share sheet.
- **Push notifications (APNs)** for everything: booking confirmations and changes, the day-before reminder ("The address is in the app."), cancellations, join-request questions to members, approval, and Yoyo's alerts (new request card ready, new member, new booking, cancellation, new message, unpaid visits, the evening briefing). Tapping a notification opens the matching screen. A notification never contains the address.
- **In-app record:** every notification a client gets also appears as a short system line in their thread with Yoyo, so nothing is lost when notifications are off. Yoyo sees those lines too. A removed or declined person's record is the screen the app shows them.
- **Yoyo's alerts are push only.** Her own screens (Today, Calendar, Requests, Messages, the briefing) are her record.
- **Notifications off:** the app asks for permission early (when someone sends a join request or redeems an invite, after admission, or at the first booking, whichever comes first) and shows "Notifications are off" while they are. There is no fallback outside the app.
- **Messages:** one thread per client with Yoyo, in the app. Yoyo replies from her iOS app. The app gives Yoyo no way to phone a client.
- **Daily briefing** to Yoyo the evening before: tomorrow's client, time, service, and her notes (appended as written, after the summary).

## 9. Deterministic, no AI
*Per ADR 0111.* The app is purely deterministic: the same inputs always give the same outputs and the same wording.
- There is no AI or model anywhere, and nothing is sent to an AI provider.
- The join-request summary card and the evening briefing are fixed sentences built from facts the app works out itself (who confirmed, who said no or didn't answer, warnings; tomorrow's visits and counts). Their wording is in ux-design §6.4.
- Name matching is rule-based (edit distance), so the same names always give the same match.
- The only randomness is for security (invite codes, sign-in tokens, ids), and it never changes what anyone sees beyond the code itself.

## 10. Privacy and safety

*Per ADR 0110.*
- **The address window.** A confirmed client (booked, or completed on the visit day) sees **Show address** on their booking from 17:00 studio time the day before until 23:59 on the visit day, if Yoyo has set an address. Outside that window, or for anyone else, the app gets the same "not found" answer. The address is never in a notification, a calendar entry, the website or a log. Yoyo sees it in Settings. The App Review demo account is exempt from the window: it sees a fixed placeholder on any upcoming booked visit at any time, never the real address.
- No member-name or phrase enumeration on the request page.
- Invites single-use, expiring, stored hashed. A forwarded link admits whoever uses it first; Yoyo is told who joined and via whom.
- No phone numbers are collected.
- Owner-only data (notes, invite tree, request cards) never served to client routes.
- Preview deployments use a separate database from production.

## 11. Platforms

*Per ADR 0110.*
- **iOS app (SwiftUI):** owner mode for Yoyo; client mode for every client. One app, role decided by the server. iPhone only.
- **Website (Next.js):** the App Store landing page (`/`), the legal pages (`/privacy`, `/terms`, `/support`), the page an invite link opens without the app (`/i/<code>`, "Get the app"), and the universal-link file. No sign-in, booking, joining or account.
- **Backend:** Next.js API routes on Vercel, Postgres via Prisma.
- Built on the patterns of the developer's existing app Roughly (`../nutrition-coach`).

## 12. Success measures (first 3 months)
- Yoyo approves or declines every request from one card, without texting anyone to check.
- Zero bookings by people outside the trust rules.
- Booking flow median under 60 seconds.
- No-show rate visible to Yoyo; fewer than 1 per month.

## 13. Release plan
1. **M1 — Foundation:** repo, CI, database, Sign in with Apple, terms.
2. **M2 — Membership:** invite links, join requests, approvals, blocking, notes.
3. **M3 — Booking:** services, calendar, book/change/cancel, owner calendar, no-shows, payments log.
4. **M4 — Communication:** messages, push notifications and their in-app record, reminders, the address window, daily briefing.
5. **M5 — Launch:** landing and legal pages live, Yoyo's app via TestFlight, then App Store.

## 14. Open questions for Yoyo
1. The service menu: names, prices, durations.
2. Terms: cancellation notice, no-shows, late arrivals, health/allergies, photos of her work.
3. One upcoming booking per client, or two for regulars?
4. Pause after 2 no-shows, or only a note?
5. Site name and web address.
6. House details shown with the address (parking, which door, pets).
7. The starting list of level-1 friends.

## Appendix — prior art
No mainstream booking app offers referral-gated booking. Jane App and MyTime can restrict booking to known clients. Vouching membership elsewhere (Blinkenshell's two vouches, Soho House proposals with committee approval, Lobste.rs invite tree, Handmade Cities' in-person tiers) matches our rules. Known failure: invites leak and get sold (Gmail, Clubhouse); our single-use, expiring invites, Yoyo's "new member, via whom" alert and owner approval address it (ADR 0110 accepts that a forwarded link admits whoever uses it first). Full notes and sources are in the spec doc.
