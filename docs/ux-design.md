# Nail Spa — UX design

**Status:** v1 draft, 2026-11-30; iPhone only, Apple sign-in only, no phones or SMS, and the address window per [ADR 0110](adrs/0110-iphone-only-apple-sign-in-no-phone-no-sms.md), 2026-12-04; no AI per [ADR 0111](adrs/0111-deterministic-only-no-ai.md), 2026-12-04 · **Source of truth for behaviour:** [`PRD.md`](./PRD.md). This file decides how it looks, reads and flows. Where they disagree, the PRD wins and this file gets fixed.

> Sections marked "per ADR 0110" describe the target state; the code catches up PR by PR.

Working name in copy below: **"Yoyo's"** (the studio). Swap for the real site name once Yoyo picks one (PRD §14.5). `{braces}` are template variables.

---

## 1. Principles

1. **Calm and warm.** It should feel like a text from a friend who does your nails, not a salon chain. Short sentences, no urgency, no upsell.
2. **One primary action per screen.** One filled button. Everything else is a text link or lives in a menu.
3. **No dead ends.** Every refusal (paused, fully booked, already booked, removed) says why in plain words and offers the next step — usually "Message Yoyo".
4. **Private by default.** Clients never see the address (except behind **Show address** in its window, per ADR 0110), other clients, who invited whom, notes, or whether a name or phrase matched. If a screen could leak it, it doesn't show it.
5. **The app decides nothing about people.** There is no AI (per ADR 0111): every summary is fixed wording over facts the code worked out (§6.4), and Yoyo's buttons do the deciding.
6. **Native feel.** Every client and owner screen is in the iPhone app and uses the platform's controls (per ADR 0110). The website's few pages share the same tokens and tone.
7. **Fewer settings, sensible defaults.** If Yoyo hasn't asked for a knob, it doesn't exist.

---

## 2. Visual direction

Feminine-but-clean: a warm porcelain background, deep plum-brown ink, and one accent the colour of a muted rose polish. No glitter, script fonts, pink gradients, or nail-emoji confetti. Lots of white space; content in cards.

### 2.1 Colour tokens

| Token | Light | Dark | Use | Contrast (on its background) |
|---|---|---|---|---|
| `bg` | `#FBF7F5` | `#1A1517` | Page background | — |
| `card` | `#FFFFFF` | `#241E21` | Cards, sheets, list rows | — |
| `border` | `#EDE4E7` | `#3A3035` | Card and row borders (1px) | decorative |
| `ink` | `#2B2226` | `#F3ECEF` | Primary text | 14.5 / 15.5 |
| `secondary` | `#6E6268` | `#B3A7AD` | Secondary text, captions | 5.5 / 7.1 |
| `faint` | `#8F8389` | `#8E8288` | Disabled text, placeholder only (never body copy) | 3.4 / 4.9 |
| `accent` | `#A23E62` | `#E79AB4` | Primary buttons, selected day/time, links | 5.8 / 7.6 |
| `onAccent` | `#FFFFFF` | `#1A1517` | Text on `accent` | 6.2 / 8.3 |
| `accentWash` | `#F7E9EE` | `#3A2630` | Selected chip background, info banners | — |
| `accentInk` | `#8A3354` | `#F2C3D3` | Text on `accentWash` | 6.7 / 9.0 |
| `success` | `#2F7A5B` | `#7FCBA8` | Paid, confirmed | 4.9 / 8.6 |
| `warning` | `#A15C1A` | `#E8A65C` | Request-card warnings, unpaid | 4.9 / 7.8 |
| `danger` | `#B3261E` | `#F08A80` | Destructive buttons and errors only | 6.1 / 6.8 |

- iOS: `Theme.swift` with an asset catalog colour set per token (Any/Dark). Web: CSS custom properties on `:root` + `@media (prefers-color-scheme: dark)`, Tailwind theme mapped to the same names.
- Never signal state by colour alone — always a word or icon too ("Paid", "Closed").

### 2.2 Type (system fonts: SF Pro on iOS, `system-ui` stack on web)

| Style | iOS text style | Web size / weight | Use |
|---|---|---|---|
| Title | `.largeTitle` (nav large title) | 28 / 700 | Screen title |
| Heading | `.title3.weight(.semibold)` | 20 / 600 | Card titles ("Your next visit") |
| Body | `.body` | 17 / 400 | Everything by default |
| Emphasis | `.headline` | 17 / 600 | Date/time on the appointment card |
| Caption | `.footnote` | 14 / 400 | Helper text, timestamps |

Use text styles, never fixed point sizes, on iOS (Dynamic Type). Web uses `rem`. Numbers in times and prices use tabular figures (`.monospacedDigit()` / `font-variant-numeric: tabular-nums`).

### 2.3 Spacing, shape, motion

| Token | Value |
|---|---|
| Spacing scale | 4, 8, 12, 16, 24, 32 |
| Screen gutter | 16 (web max content width 480, centred) |
| Card padding | 16 |
| Card radius | 16 · buttons/chips 12 · day cells: circle |
| Button height | 50 (full-width primary), min tap target 44×44 |
| Motion | System defaults only; respect Reduce Motion. No celebratory animations beyond a checkmark on "You're booked". |

Icons: SF Symbols on iOS, a matching outline set (e.g. Lucide) on web. One small studio mark (a simple rounded nail/polish-bottle glyph) for app icon and sign-in — no stock clip-art.

### 2.4 Tone of voice

Friendly, short, first-person from Yoyo where it's a personal message, neutral "we" for system rules. Plain dates ("Thu 4 Dec, 10:30am"). At most one emoji, only in celebratory moments, never in refusals.

| Do | Don't |
|---|---|
| "You're booked! See you Thu 4 Dec at 10:30am." | "Booking #4821 CONFIRMED ✅💅✨" |
| "That day's taken. Here are the next open days." | "Error: slot unavailable." |
| "Booking is paused on your account. Message Yoyo and she'll sort it out." | "You have been restricted due to no-shows." |
| "Thanks — we'll be in touch." | "Your request was rejected." |

---

## 3. Information architecture

<a id="31-role-routing-both-platforms"></a>
### 3.1 Role routing

*Per ADR 0110.*

```
Signed out ─► Sign in with Apple
   └─► terms not accepted (or new version) ─► Terms (asks for your name if Apple didn't give it)
        └─► role from server:
             owner      ─► Owner app
             client     ─► Client app
             requester  ─► Join screen (accept invite if a code is held, else Request to join / Request status)
             blocked    ─► Neutral "not able to take new clients" screen (+ Sign out)
```

An invite code from a link is held through sign-in and terms and consumed at the end. Blocked users see the same copy as declined requesters (no hint that they were blocked).

### 3.2 Website (landing page)

*Per ADR 0110.*

The website is a landing page for the iOS app; every client and owner screen lives in the app, and every client has an iPhone ([ADR 0091](adrs/0091-website-is-a-landing-page-ios-only-client.md), ADR 0110). No web sign-in, booking, joining or account. Each page: studio mark and name at the top, one message, the **Download on the App Store** badge, "How it works" (1. A friend invites you · 2. Get the app · 3. Book your visit), and Terms · Privacy · Support in the footer. Mobile-first single column; from 768px the message and "How it works" sit side by side.

| Route | Screen | Notes |
|---|---|---|
| `/` | Landing (the App Store marketing URL) | "Book with Yoyo — by invitation." + a short warm line, the badge, "Have the secret phrase from a friend? You can ask to join in the app." |
| `/i/{code}` | Invite link without the app: "Get the app" | "{Inviter first name} invited you to book with Yoyo." + badge + "After installing, tap your link again." If the inviter's name can't be quoted safely: "You're invited to book with Yoyo." Any link that can't be used (expired, used, revoked, unknown), and also too many tries or a server problem → one neutral message "We couldn't check this invite right now. Try again in a little while, or ask your friend to send it again." (+ "Have the secret phrase? Get the app and ask to join there."). In the app, a failed redeem still shows "This invite link isn't working…" (§4.1). |
| `/privacy`, `/terms`, `/support` | Text pages | Marked as placeholders until Yoyo's final text; `/terms` shows the current studio terms |

There is no `/m/{id}` page: nothing links to a confirmation from outside the app.

The badge is Apple's style (black in light mode, white in dark mode). Until the app is listed (`APP_STORE_URL` unset) it is dimmed and reads "Coming soon to the App Store".

### 3.3 Client mode — iOS (TabView)

| Tab | SF Symbol | Root screen | Contains |
|---|---|---|---|
| Visit | `calendar` | My appointment | Upcoming card → Change / Cancel, and **Show address** in its window (§4.11); Book flow pushed as a sheet; past visits list (date, service, price, paid/unpaid) |
| Messages | `bubble.left` | Thread with Yoyo | Yoyo's messages, yours, and short system lines (the in-app record of every notification, §6.1) |
| Invite | `person.badge.plus` | Invite a friend | **Level-1 only** — tab is absent (not disabled) for level-2 |
| Account | `person.crop.circle` | Account | Edit name, notifications, terms & privacy, sign out, delete account |

Member-confirmation asks appear as a card at the top of the Visit tab (and as a push) until answered. While notifications are off, a "Notifications are off" banner sits at the top of Visit (§5; per ADR 0110).

### 3.4 Owner mode — iOS (TabView, 5 tabs)

Seven areas fit into five tabs: Requests live inside People; Payments live on Today (what's unpaid) and in Settings (full log).

| Tab | SF Symbol | Root | Contains |
|---|---|---|---|
| Today | `sun.max` | Today | Today's client card (name, time, service, price, notes, Mark completed / No-show / Paid); "Needs you" list: request cards ready, unpaid visits, unanswered messages; tomorrow preview (briefing) |
| Calendar | `calendar` | Month grid + agenda | Day detail: booking or open/closed; Close day / range; reopen |
| People | `person.2` | Segmented: **Clients · Requests** (badge = pending cards) | Client list (search, sort by name/last visit) → Client detail; Requests → Request card; "Invite a friend" (+ in nav bar) adds level-1 |
| Messages | `bubble.left.and.bubble.right` | Thread list (unread first) | Thread → reply; "View client" link |
| Settings | `gearshape` | Grouped list | **Studio:** Menu, Hours & rules, Days off · **Joining:** Secret phrase, Invite expiry · **Money:** Venmo handle, Payments log · **Home:** Address & arrival notes · **Legal:** Studio terms (version), Platform terms · Account: Sign out |

**Client detail** sections: header (name, level badge "Friend"/"Friend of {inviter}", member since; no phone, per ADR 0110) · Next visit · Private notes (editable, "Only you can see this") · Invited by (tappable) and people they invited · History (visits, no-shows, paid status) · Booking paused toggle (shown when paused) · Message · **Remove client** (destructive, at bottom).

Tab badges: People (pending request cards), Messages (unread threads). Today has no badge — it's the landing tab.

---

## 4. Key flows

### 4.1 Invite accept

*Per ADR 0110.* In the iOS app; without the app the link shows "Get the app" (§3.2).

1. Friend taps the link a member shared with them (Messages, WhatsApp, anything) → `/i/{code}` (the universal link opens the app if installed).
2. Landing: "Kara invited you to book with Yoyo." → **Sign in with Apple**.
3. Terms (with a required **Your name** field if Apple gave us no name, prefilled with any name the server already holds; see §4.2a) → server redeems the code → the app asks for notification permission (if not yet asked) → "Welcome! You can book now." → My appointment (empty state with **Book a visit**). If the redeem fails (someone else used the link first, or it expired meanwhile), the same generic message as the landing shows: "This invite link isn't working. Ask your friend to send you a new one."

```
┌───────────────────────────┐
│          [mark]           │
│                           │
│  Kara invited you to      │
│  book with Yoyo.          │
│                           │
│  A quiet, one-chair nail  │
│  studio. Invite only.     │
│                           │
│ [   Sign in with Apple  ] │
│                           │
│  Terms · Privacy          │
└───────────────────────────┘
```

The preview says only whether the link is usable, plus the inviter's first name when it is (`{valid, inviterFirstName?}`, ADR 0037). So every unusable link looks the same, and the copy cannot name the inviter:

| Case | Shown |
|---|---|
| Expired, already used, revoked, or unknown code (landing) | "This invite link isn't working. Ask your friend to send you a new one." (+ "Have the secret phrase? Request to join") |
| Used by someone else between the landing and the redeem | The same: "This invite link isn't working. Ask your friend to send you a new one." |
| Already a member | Skip straight to home. |

### 4.1a Invite a friend

*Per ADR 0110.* The Invite tab: "Invite a friend to book with Yoyo." + one field **Who's this for?** (a label for your own list, which Yoyo also sees; it never becomes the friend's name) + **Create link**. The app then opens the iOS share sheet with the link; the inviter picks how to send it. Below the form, the list of their invites with each one's state (Sent · Joined · Expired · Revoked) and **Revoke** on unused ones. Under the button: "The link works once and expires in {inviteTtlDays} days. Only share it with the friend you mean." (`{inviteTtlDays}` is the Settings value, default 7, sent with the invite list; never hard-coded and never worked out on the phone. It shows from the first load, before anything is shared. If the server sends no `inviteTtlDays`, the line drops only the day count: "The link works once. Only share it with the friend you mean.") No phone field, and the studio sends nothing.

### 4.2 Request to join (secret phrase)

*Per ADR 0110.*

1. Signed-in non-member who has accepted the terms, with no invite code → Join screen.
2. Fields: Secret phrase · Your full name (prefilled with the name the server holds, from Apple or the terms screen, §4.2a) · Someone who knows you · Someone else who knows you. One button **Send request**.
3. On submit, **always** go to "Request sent" — regardless of phrase or name matches, and even over the rate limit. There is no other outcome (no enumeration). Right after submitting, the app asks for notification permission (if not yet asked), so the approval or decline reaches them (per ADR 0110).
4. Re-opening shows "Request sent" with the date; no status changes are shown until Yoyo decides (approval → welcome; decline → neutral screen).
5. While `me.canWithdrawRequest` is true, "Request sent" offers a way to take the request back and send a corrected one (`DELETE /api/v1/join-request`, then the join form again; [ADR 0119](adrs/0119-early-request-decisions-withdraw-and-request-cap.md)). It looks the same whatever happened to the request. After three requests the option is gone and the last one stays.

```
┌───────────────────────────┐
│ Request to join           │
│                           │
│ Yoyo's is invite-only.    │
│ If a friend gave you the  │
│ secret phrase, ask here.  │
│                           │
│ Secret phrase             │
│ [_____________________]   │
│ Your full name            │
│ [_____________________]   │
│ Two people who know you   │
│ (Yoyo's clients)          │
│ [_____________________]   │
│ [_____________________]   │
│                           │
│ [      Send request     ] │
│                           │
│ Have an invite link?      │
│ Tap it again to open it.  │
└───────────────────────────┘

┌───────────────────────────┐
│          ✓                │
│ Thanks, {first name}.     │
│                           │
│ Your request is in. If it │
│ can go ahead, you'll hear │
│ from Yoyo in the app      │
│ within a few days.        │
│                           │
│ Sent Mon 30 Nov           │
│                [Sign out] │
└───────────────────────────┘
```

Rules: no autocomplete or suggestions on the name fields (no enumeration); no inline "phrase incorrect"; validation only for what the server checks of the body alone: empty fields, the two names being the same, a field over 60 characters, and your own name not being a plain name (letters only; ADR 0087, ADR 0101). No visible lockout: over the server's rate limit the screen still says "Request sent" (the extra tries are quietly filtered).

### 4.2a Terms and your name

*Per ADR 0110.* The name comes from Apple's `fullName` at first sign-in. If Apple didn't give one, the Terms screen shows a required **Your name** field above **I agree**, prefilled with any name the server already holds; it is saved with `PATCH /api/v1/me` before the terms are accepted, and must pass the person-name rule (`bad_name` shows inline under the field). The server enforces the order: accepting while the name is still null is `409 needs_name`, which the app answers by showing the name field. A name Apple sent that fails the person-name rule (a link, digits, a bidi character) is not kept, so the field shows for that person too. The invite's "Who's this for?" label is never used as the member's name. A `409 terms_changed` reloads the terms with the app's own copy (§6.3; ADR 0107's surviving rule).

### 4.3 Member confirmation ("Kara Lee says she knows you…")

*Per ADR 0110.*

1. Matched member gets a push (route `/confirmations/{id}`) and, in the app, a card on the Visit tab until it is answered or closed.
2. Screen shows only the requester's name as typed. Never shows the other named member, the phrase, or match confidence.
3. Yes / No, optional note "Anything Yoyo should know? (only Yoyo sees this)". Submit → "Thanks — that helps Yoyo a lot."
4. Expired (48h passed or decided) → "Thanks — this one's already been sorted."
5. Reopened after answering (the push again, another device) → "You've already answered this one." + "Thanks — that helps Yoyo a lot." No form; the note is never shown back ([ADR 0101](adrs/0101-ios-join-form-checks-body-rules-and-vouch-card-opens-confirmation.md)).
6. iOS: the Visit card shows "Quick question", "{Name} says you know each other. Is that right?" and **Answer**, which opens this screen.

```
┌───────────────────────────┐
│ Quick question            │
│                           │
│ Kara Lee says you know    │
│ each other. Is that right?│
│                           │
│ ( ) Yes, we know each     │
│     other                 │
│ ( ) No, or I'm not sure   │
│                           │
│ Note for Yoyo (optional)  │
│ [_____________________]   │
│                           │
│ [         Send          ] │
│ Only Yoyo sees your answer│
└───────────────────────────┘
```

Wording avoids pronoun guesswork: "{Name} says you know each other." (the PRD's "says she knows you" is the intent, not the literal string).

### 4.4 Booking

One screen, four steps revealed progressively (a sheet with `NavigationStack`). Sticky summary + one button at the bottom.

1. **Day** — month calendar, **tomorrow** → end of the booking window (28 days). Today is never bookable (shown dimmed, labelled "today"); there is no minimum notice and no evening cut-off in v1. Open days are tappable; closed/taken days are dimmed with a reason on tap-hold/VoiceOver. "Next month" arrow only when the window spans it.
2. **Start time** — chips every 30 min from 9:00. Only times where at least the **shortest** active service ends by 14:00.
3. **Service** — dropdown (a `Picker` menu): "Gel manicure — $45 · 60 min". Services that wouldn't end by 14:00 at the chosen time are disabled with "(too long for 1:30pm)". Changing time keeps the service if it still fits, else clears it.
4. **Confirm** — summary card + **Book**. Then "You're booked!" with Add to calendar (EventKit; never the address, per ADR 0110) and Done → My appointment.

```
┌───────────────────────────┐
│ ‹  Book a visit           │
│                           │
│ Pick a day   December  ›  │
│ M  T  W  T  F  S  S       │
│ ·  1  2  3 (4) 5  6       │
│ 7  ·  9  10 11 ·  13      │   · = closed/taken (dimmed)
│ ...                       │   (4) = selected
│                           │
│ Pick a time               │
│ [9:00][9:30][10:00]       │
│ [10:30][11:00][11:30] ... │
│                           │
│ Service                   │
│ [ Gel manicure — $45  ▾ ] │
│                           │
├───────────────────────────┤
│ Thu 4 Dec · 10:30am       │
│ Gel manicure · $45        │
│ [         Book          ] │
└───────────────────────────┘
```

Server re-checks everything on Book. If the day was taken meanwhile: "Someone just booked that day. Pick another?" and the calendar refreshes with the day dimmed.

### 4.5 Change / cancel

From My appointment card: **Change** (secondary) and **Cancel visit** (text link, danger colour).

- **Change** opens the Booking screen pre-filled; the current slot shows as selected and counts as open. Button reads **Move my visit**. On success: "All set — see you {new date} at {time}." The old slot is released only when the new one succeeds.
- **Cancel** → confirmation dialog: "Cancel your visit on Thu 4 Dec at 10:30am?" [Cancel visit] [Keep it]. Then: "Your visit is cancelled. Book again anytime." with **Book a visit**.
- On the day of the visit: Change and Cancel are replaced by "It's your visit day, so please message Yoyo to change it." and **Message Yoyo** ([ADR 0092](adrs/0092-ios-change-cancel-and-pay-on-my-appointment.md); the app follows the server's `canChange`). (A longer cancellation cut-off, e.g. 24h, is a possible later setting, not v1.)

### 4.6 Owner request card

*Per ADR 0110* (no phone on the card). Lives in People › Requests, pushed when ready (both members answered or 48h). Card layout:

```
┌───────────────────────────┐
│ Request · Mon 30 Nov      │
│ Jamie Ortiz               │
│                           │
│ ✓ Kara Lee — "Yes. Gym    │
│   friend, lovely."        │
│ – Priya S. — no answer    │
│   (48h passed)            │
│                           │
│ ⚠ Similar to a removed    │
│   client: "Jamie Ortez"   │
│                           │
│ Summary                   │
│ Jamie Ortiz named 2       │
│ people; 1 confirmed. ...  │
│                           │
│ [ Decline ]  [ Approve ]  │
└───────────────────────────┘
```

- Rows per named person: ✓ confirmed / ✗ said no / – no answer / ? no member matched ("No client matched 'Bex'"). Owner sees match details; requester never does.
- Warnings (in `warning` colour with icon and text): similar name to a removed or blocked person.
- **Summary** (per ADR 0111): the template in §6.4, plain "Summary" with no AI label. It repeats the rows and warnings in sentences, so the card reads on its own in a notification preview or to VoiceOver.
- **Filtered requests never reach Yoyo.** A wrong phrase or a blocked identity (Apple sign-in or email) is filtered server-side: no card, no count, no "refused" list in v1. The requester gets the same neutral decline, on the same clock, as a real one.
- **Approve** → confirm "Approve Jamie? They'll join via request (confirmed by Kara Lee) and can book right away." (or "They'll join via request and can book right away." with no YES) Approve joins at depth 2; `invitedBy` = the first member who confirmed YES. Client detail then shows "via request (confirmed by Kara Lee)" (or "via request" if Yoyo approved with no YES).
- **Decline** → confirm "Decline Jamie? They'll see a polite message in the app. They won't be told why." Declining does **not** block; removing a client does (§4.7). No "block" toggle in v1.
- **Still confirming** (per [ADR 0119](adrs/0119-early-request-decisions-withdraw-and-request-cap.md)): a card in the Confirming list offers Approve and Decline as well (the API's `canDecide`), so Yoyo need not wait 48 hours for a request nobody can vouch for. Deciding closes the members' open asks.
- After either, the card moves to a "Decided" list (last 30 days), read-only.

### 4.7 Owner removes a client

*Per ADR 0110.* Client detail → **Remove client** → full sheet (not a small alert, because consequences matter):

```
┌───────────────────────────┐
│ Remove Jamie Ortiz?       │
│                           │
│ • Their visit on Thu 4 Dec│
│   will be cancelled.      │
│ • The app will show them  │
│   a short, neutral note.  │
│ • Their Apple sign-in and │
│   email are blocked for   │
│   good — even if they     │
│   delete their account.   │
│ • Kara Lee (who invited   │
│   them) isn't affected.   │
│ • 2 people Jamie invited  │
│   stay as clients.        │
│                           │
│ [   Remove and block    ] │  danger
│        Keep client        │
└───────────────────────────┘
```

Removed clients drop out of the client list into a collapsed "Removed" section (read-only history, notes kept).

### 4.8 Account deletion (client)

1. Account → **Delete account** (bottom, danger text).
2. Screen: "Delete your account? This cancels your upcoming visit (Thu 4 Dec), removes your details and messages, and signs you out. This can't be undone." Type-to-confirm is overkill — use a two-button confirm: **Delete account** (danger) / Keep my account.
3. On success: signed out to Sign in with banner "Your account has been deleted."
4. Level-1 deleting: add line "People you invited keep their accounts."
- **Delete account** shows Apple's sheet once more, as the second confirmation: the server needs a fresh authorization code to revoke the Apple credential (per ADR 0116). Closing the sheet deletes nothing; if Apple fails, the account is deleted anyway.
- Delete account is also a small link on every screen without tabs (terms, join, request sent, the closed screen), so removed and waiting people can delete too (per ADR 0116).

### 4.9 Venmo pay link

- Appears on My appointment once the visit's end time passes (or Yoyo marks completed), until Yoyo marks paid.
- Card: "Thanks for coming in! Total $45." **Pay Yoyo on Venmo** (primary) → `venmo://paycharge?txn=pay&recipients={handle}&amount=45&note=Nails {date}`, falling back to `https://venmo.com/{handle}` on web/no app. Below: "Paid another way? No need to do anything — Yoyo will mark it."
- When marked paid: card becomes "Paid — thank you!" for the rest of the day, then moves to history.
- Owner: Today's "Needs you" shows "Unpaid: Jamie · $45" with a swipe/inline **Mark paid**. End-of-day push (6pm): "Did Jamie pay today? Tap to mark it."

### 4.10 Notification tap routing

*Per ADR 0110.* Every notification is a push; each client one also leaves a system line in the thread with Yoyo (§6.1). Yoyo's own alerts are push only: her screens (Today, Calendar, Requests, Messages, the briefing) are her record.

| Notification | Audience | Opens |
|---|---|---|
| New request card ready | Owner | People › Requests › that card |
| New member (via an invite) | Owner | Today |
| New booking / changed booking | Owner | Calendar › that day |
| Cancellation | Owner | Calendar › that day (now open) |
| New message | Owner | Messages › that thread |
| End-of-day unpaid nudge | Owner | Today, scrolled to "Needs you" |
| Evening briefing | Owner | Today (tomorrow preview expanded) |
| Booking confirmed / changed / cancelled by you | Client | Visit tab |
| Day-before reminder | Client | Visit tab (with **Show address**, §4.11) |
| Message from Yoyo | Client | Messages |
| Member confirmation ask | Client | Member confirmation screen |
| Booking cancelled by Yoyo | Client | Visit tab (empty state with Book) |
| Booking paused, request approved | Client | Messages |

If the target no longer exists (request decided, booking cancelled), land on the tab root with a one-line banner ("That request has already been decided."). If the user is signed out, route after sign-in.

### 4.11 Show address

*Per ADR 0110.* On My appointment, a confirmed visit's card shows **Show address** (secondary button) from 17:00 the day before until the end of the visit day, whenever the server's `canShowAddress` says so. It is hidden when Yoyo hasn't set an address, and absent outside the window (not disabled). A visit booked or moved onto tomorrow after 17:00 shows it straight away.

- **A completed visit on its visit day** (Yoyo marked it done before the day ended) keeps **Show address** on its card until the end of the day, wherever that card is listed: still as the upcoming card, or already under past visits. The app follows `canShowAddress` on each booking, not the list it is in.
- **The App Review demo account** sees **Show address** on any upcoming booked visit at any time, and it shows a fixed placeholder address, never the real one (ADR 0110).
- Tap → the address and Yoyo's arrival notes appear on the card. Nothing is saved: the app keeps it in memory only and forgets it when it goes to the background or signs out. (Whether to add Copy or Open in Maps, each of which leaves a copy outside the app, is open: §9.)
- Any refusal (the window closed meanwhile, the visit was cancelled, the address was removed) shows one neutral line: "The address isn't available right now. Message Yoyo if you need it." + **Message Yoyo**. It never says why.
- The address never goes into Add to calendar, a notification or the thread.
- VoiceOver: "Show address, button"; once shown, the address is read as one element.

---

## 5. States

| Screen | Loading | Empty | Error | Blocked / paused |
|---|---|---|---|---|
| My appointment | Skeleton card | "No visit booked." + **Book a visit** | "Couldn't load your visit. Pull to refresh." | Paused: "Booking is paused on your account. Message Yoyo and she'll sort it out." + **Message Yoyo** |
| Book — calendar | Skeleton grid | All days unavailable this window: "Yoyo's fully booked for the next 4 weeks. New days open each morning." + **Message Yoyo**. Nothing on the menu fits the day (`menuFits: false`, ADR 0120): "Yoyo isn't taking bookings yet." + **Message Yoyo** | "Couldn't load open days." + Try again | Already booked: show the existing visit, "You can have one visit booked at a time." + **Change my visit** · Paused: as above |
| Book — closed day (tap) | — | — | — | "Yoyo's closed that day." / "That day's taken." (sheet tooltip, no navigation) |
| Book — times | Chip placeholders | (only on open days, never empty) | Slot taken on submit: "Someone just booked that day. Pick another?" | — |
| Messages | Spinner in thread | "Say hi to Yoyo — questions about your visit, colours, anything." | Failed send: message shows "Not sent · Tap to retry" | Removed users can't reach it (signed-out flow) |
| Invite (per ADR 0110) | — | "Invite a friend to book with Yoyo." + **Who's this for?** + **Create link** → share sheet (§4.1a) | A name the server refuses (`bad_name`): inline under the field | Level-2: tab/route absent |
| Notifications off (per ADR 0110) | — | — | — | Banner on Visit (client) and Today (owner): "Notifications are off. Turn them on to hear about your visits." + **Turn on** (opens the app's Settings page) |
| Account | Skeleton | — | Save failed: inline under field | New terms: Terms screen stands in front |
| Declined / removed / blocked | — | "Thanks for your interest in Yoyo's. She isn't able to take new clients right now." + Sign out (this screen is their whole record, per ADR 0110) | — | — |
| Owner Today | Skeleton | No booking today: "No one booked today. Enjoy the day off." + "Needs you" if any | Banner + retry | Day closed: "You're closed today." |
| Owner Today and Calendar: no client can book (`menuIssue`, ADR 0120) | — | — | — | A card above the day: no services: "Clients can't book yet." / "Your menu has no services. Add one and your open days can be booked." + **Add a service** (Settings › Menu); none fits the hours: "No service fits your hours, so clients can't book." / "Every service runs past your closing time. Lengthen your hours, or shorten a service." + **Hours & rules**, **Menu**; a reason this build doesn't know: "Clients can't book right now." / "Check your menu and your hours: no service can be booked as they are." + **Menu**, **Hours & rules** |
| Owner Requests | Skeleton | "No requests waiting." | Banner + retry | — |
| Owner Calendar | Skeleton grid | (always shows grid) | Banner + retry | — |
| Owner Clients | Skeleton rows | "No clients yet. Tap + to invite your first friend." | Banner + retry | — |
| Owner Messages | Skeleton | "No messages yet." | Banner + retry | — |
| Owner Payments log | Skeleton | "Nothing to show yet." | Banner + retry | — |
| Offline (all) | — | — | Top banner "You're offline. Changes will need a connection." Buttons that write are disabled. | — |

---

## 6. Copy

<a id="61-sms-twilio--keep-under-160-chars-where-possible-always-start-with-the-studio-name-so-its-recognisable"></a>
### 6.1 In-app record — the system lines in the client's thread

*Per ADR 0110.* There are no text messages. Every notification a client gets also leaves one short system line in their thread with Yoyo, shown centred in `secondary` caption style with its time, not as a bubble, and never counted unread. Yoyo sees the same lines in that client's thread. They never contain the address or a link. A removed or declined person has no thread; the neutral screen (§5) is their record.

| Event | Line |
|---|---|
| Booking confirmation | `You're booked for {Thu 4 Dec} at {10:30am} — {Gel manicure}, ${45}.` |
| Booking changed | `Your visit is now {Fri 5 Dec} at {11:00am}.` |
| Day-before reminder | `See you tomorrow at {10:30am} for {Gel manicure}. The address is in the app.` |
| Cancelled by client | `Your visit on {Thu 4 Dec} is cancelled.` |
| Cancelled by Yoyo | `Yoyo has had to cancel your visit on {Thu 4 Dec}.` |
| Request approved | `Welcome! You can book your first visit now.` |
| Booking paused (after 2nd no-show) | `We missed you today. Booking is paused for now — message Yoyo to sort it out.` |

The member confirmation ask leaves no line: its record is the "Quick question" card on Visit (§4.3). A message from Yoyo is its own record.

Address appears **only** behind **Show address** in its window (§4.11). Never in confirmations, calendar entries, pushes, record lines, email or web pages.

### 6.2 Push

*Per ADR 0110.*

| Event | Title | Body |
|---|---|---|
| Request card ready (owner) | New request | `Jamie Ortiz — 1 of 2 confirmed. Tap to decide.` |
| New member via an invite (owner) | New member | `Lee, via Kara` |
| New booking (owner) | New booking | `Jamie · Thu 4 Dec, 10:30am · Gel manicure` |
| Changed (owner) | Booking moved | `Jamie moved to Fri 5 Dec, 11:00am` |
| Cancellation (owner) | Cancelled | `Jamie cancelled Thu 4 Dec. That day's open again.` |
| Message (owner) | Jamie Ortiz | first 100 chars of message |
| Briefing (owner, ~7pm) | Tomorrow | `Jamie at 10:30am — Gel manicure. 1 note.` / `No one booked tomorrow.` |
| Unpaid nudge (owner, 6pm) | Payment | `Did Jamie pay today? Tap to mark it.` |
| Booking confirmed (client) | You're booked | `Thu 4 Dec, 10:30am · Gel manicure` |
| Booking changed (client) | Visit moved | `Now Fri 5 Dec, 11:00am. See you then!` |
| Reminder (client) | See you tomorrow | `10:30am · Gel manicure. The address is in the app.` |
| Cancelled by client (client) | Visit cancelled | `Your visit on Thu 4 Dec is cancelled. Book again anytime.` |
| Cancelled by Yoyo (client) | Visit cancelled | `Yoyo has had to cancel your visit on Thu 4 Dec. Tap to pick another day.` |
| Booking paused (client) | Booking paused | `We missed you today. Message Yoyo to sort it out.` |
| Request approved (client) | Welcome! | `You can book your first visit now.` |
| Request declined (requester) | Yoyo's | `Thanks for your interest. Yoyo isn't able to take new clients right now.` |
| Message from Yoyo (client) | Yoyo | first 100 chars |
| Member ask (client) | Quick question | `Does Kara Lee know you? Tap to answer.` |

Lock-screen privacy: no push ever includes the address; owner message previews follow the iOS "Show previews" setting. Names in pushes pass the person-name rule first (AGENTS.md).

### 6.3 Rule refusals and errors (in-app)

| Situation | Message |
|---|---|
| Already have a booking | You can have one visit booked at a time. Change your current one instead? |
| Booking paused | Booking is paused on your account. Message Yoyo and she'll sort it out. |
| Fully booked window | Yoyo's fully booked for the next 4 weeks. New days open each morning. |
| Nothing on the menu can be booked | Yoyo isn't taking bookings yet. |
| Closed day | Yoyo's closed that day. |
| Day taken | That day's taken. |
| Service too long for time | Too long for a {1:30pm} start — try an earlier time. |
| Lost race | Someone just booked that day. Pick another? |
| Change/cancel on the day | Your visit is today, so please message Yoyo to change it. |
| Terms changed while on screen | The terms were just updated. Please read them again. |
| Sign in with Apple didn't complete (Apple's error, a token the server refuses, the connection; cancelling the sheet shows nothing; the sign-in limit shows the "lot of tries" line) | Sign-in didn't go through. Please try again. |
| Generic network | Something went wrong on our side. Please try again. |
| Invite: friend is level-2 trying to invite | (never shown — no entry point) |
| Invite link can't be used (expired, used by someone else, revoked, unknown) | This invite link isn't working. Ask your friend to send you a new one. |
| Address not available (any `404` from the address route, per ADR 0110) | The address isn't available right now. Message Yoyo if you need it. |

There is no phone step, so no code or phone-number copy (per ADR 0110).

Avoid: "error", "denied", "invalid", "rejected", "unauthorised" in client-facing copy.

The app owns this copy: it lives in `ErrorCopy.swift`, keyed by error code, and the app ignores the server's `message` for any code it knows (ADR 0107, whose refusal-copy and `terms_changed` parts stand after ADR 0110).

### 6.4 Summaries — the request card and the evening briefing

*Per ADR 0111.* There is no AI. Both summaries are fixed sentences over facts the server computes, so the same facts always read the same. Names a member typed are shown as she typed them, a note on one line. Yoyo's own notes are never in a summary; the briefing appends them after it, verbatim, under "Your notes on {Kara}:".

**Request card** (one sentence per item, in this order; leave out any that doesn't apply):

| Item | Wording |
|---|---|
| Headline | `{Jamie Ortiz} named {2} people; {1} confirmed.` — `none` for 0, `both` when 2 of 2 |
| A yes | `{Kara Lee} said yes.` / `{Kara Lee} said yes: "{Gym friend, lovely.}"` |
| A no | `{Mia Chen} said no.` / `{Mia Chen} said no: "{Never met her}".` |
| No answer by the deadline | `{Mia Chen} didn't answer by the deadline.` / `{Kara Lee} and {Mia Chen} didn't answer by the deadline.` |
| A name no client matched | `No client matched "{Jen S.}"` (a period after the quote unless the name already ends in one) |
| Similar to someone removed or blocked | `Similar to someone removed or blocked: "{Jamie Ortez}", "{Jaime Ortiz}".` |

For example: `Jamie Ortiz named 2 people; 1 confirmed. Kara Lee said yes: "Gym friend, lovely." Mia Chen didn't answer by the deadline.`

**Evening briefing** (for the day it's about; the push in §6.2 is separate):

| Item | Wording |
|---|---|
| Headline | `{Fri 4 Dec}: no one is booked.` / `{Fri 4 Dec}: {1} visit.` / `{Fri 4 Dec}: {2} visits.` |
| Each visit, by start time | `{Kara} at {10:00am} — {Gel manicure}, {60} minutes.` |
| Closed day | `The studio is closed that day.` |
| Requests waiting | `{1} join request is waiting for you.` / `{2} join requests are waiting for you.` |
| Unpaid visits | `{1} visit is still unpaid.` / `{2} visits are still unpaid.` |

For example: `Fri 4 Dec: 1 visit. Kara at 10:00am — Gel manicure, 60 minutes. 1 join request is waiting for you.`

---

## 7. Accessibility

- **Dynamic Type** up to AX5. At accessibility sizes the calendar switches from a 7-column grid to a vertical list of open days ("Thu 4 Dec — open"); time chips wrap to 2 then 1 per row. Web: layouts reflow at 200% zoom with no horizontal scroll.
- **VoiceOver labels:**
  - Day cell: `"Thursday 4 December, open"` / `"…, closed"` / `"…, taken"` / `"…, selected"`; closed and taken days are announced, not hidden, so the user knows why. Today: append `"today"`.
  - Time chip: `"10:30 AM, available"` + selected trait. Group chips under heading "Pick a time".
  - Service picker: `"Gel manicure, 45 dollars, 60 minutes"`; disabled: `"…, too long for this start time"`.
  - Appointment card read as one element: `"Your next visit: Thursday 4 December at 10:30 AM, Gel manicure, 45 dollars"` with actions Change / Cancel as custom actions.
  - Request card rows: `"Kara Lee confirmed: Yes. Note: Gym friend, lovely."`; warnings prefixed `"Warning:"`.
- **Contrast:** all text pairs in §2.1 ≥ 4.5:1 except `faint`, which is restricted to placeholders/disabled. Focus ring on web: 2px `accent` + 2px offset.
- **Tap targets:** ≥ 44×44 pt; day cells ≥ 44 even if the grid scrolls; ≥ 8pt between chips.
- **Motion and colour:** respect Reduce Motion; status always has text, not colour only.
- **Forms:** visible labels (not placeholder-only); `.name` for your own name; no autocomplete on the request form's member fields.

---

## 8. Decisions made here (engineers/owner should know)

1. **Owner tabs:** Today · Calendar · People (Clients | Requests) · Messages · Settings. Payments = Today "Needs you" + Settings › Payments log.
2. **Client home is "My appointment"** (Visit tab). Booking is a flow from it, not its own tab — with one upcoming booking at a time, a separate Book tab would mostly show "already booked".
3. **Invite tab is hidden, not disabled,** for level-2 clients.
4. **Booking order follows the PRD** (day → time → service). Times shown fit the shortest service; longer services are disabled per time with a reason.
5. **The address is behind Show address, in its window** (per ADR 0110): from 17:00 the day before until the end of the visit day, for a confirmed visit, when an address is set. Never in a notification, the thread or a calendar entry. A visit booked or moved onto tomorrow after 17:00 shows it at once, and its reminder is sent right after the confirmation or "changed" push (ADR 0100).
6. **Request response is identical** for every phrase/name outcome, including over the rate limit; there is no visible lockout.
7. **Member-confirmation wording** avoids pronouns: "Kara Lee says you know each other."
8. **Declined, removed and blocked people see the same neutral screen**, which is their whole record (per ADR 0110).
9. **Approved requesters' `invitedBy`** = first member who confirmed YES (needed for the tree); shown to Yoyo as "via request (confirmed by Kara Lee)" (ADR 0070). The owner tree shows each person's stored depth (level), not how deep they sit in the tree.
10. **Add-to-calendar events contain no address.**
11. **Today is never bookable**; no minimum notice and no evening cut-off in v1.
12. **Filtered requests** (wrong phrase, blocked) never reach Yoyo; declining doesn't block, removing does.
13. **An invite is a link the inviter shares** from the share sheet; it works once, for whoever opens it first, and expires after `inviteTtlDays` (a setting, default 7). No phone number and no email (per ADR 0110).
14. **One generic message for every unusable invite link** (expired, used, revoked, unknown): "This invite link isn't working. Ask your friend to send you a new one." (ADR 0037).
15. **Every notification is a push plus a system line in the thread** (per ADR 0110); there are no texts.

## 9. Open UX questions for Yoyo

1. ~~Reminder timing~~ Decided: the reminder push goes at 5pm the day before, and the address window opens at the same time (ADR 0110).
2. ~~How late can someone book?~~ Decided for v1: from tomorrow onward, any time; today is never bookable. "Book by 8pm the evening before" is a possible later setting, not v1.
3. **Cancellation cut-off (later):** v1 lets clients change/cancel up to the day before. Want more notice (e.g. 24h) as a later setting?
4. ~~Address in the app~~ Decided: in the app only, behind Show address, from 5pm the day before to the end of the visit day (ADR 0110). Still open: should the shown address offer Copy or Open in Maps, which each leave a copy outside the app?
5. ~~Wrong-phrase requests~~ Decided for v1: dropped silently. A low-priority "Refused" list could be added later if wanted.
6. ~~Inviting someone who's already a client~~ Moot: an invite is a link the inviter shares, so there is no number to check (ADR 0110).
7. **"Friend" labels:** happy for clients to see nothing about levels at all (current design), with only you seeing "Friend" / "Friend of Kara"?
8. **Venmo:** is a "Pay on Venmo" button wanted on every visit, or only for clients who've used Venmo before? Cash/other always fine?
9. **Studio name and tone:** "Yoyo's" as the name in notifications, or something else? First-person ("See you tomorrow! — Yoyo") or studio voice?
