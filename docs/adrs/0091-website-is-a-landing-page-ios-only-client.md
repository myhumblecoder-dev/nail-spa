# 0091. The website is a landing page; the iOS app is the only client

- Status: Accepted; `/m/[id]` deleted and the AASA lists `/i/*` only, amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md)
- Date: 2026-12-01
- Deciders: Owner (BotGuild AI LLC), orchestrator; written by server-engineer (S5.2)
- Related: supersedes the website and Android parts of [0013](0013-native-swiftui-app-plus-nextjs-website.md) and the web-fallback part of [0024](0024-universal-links-with-web-fallback.md); [0037](0037-no-enumeration.md), [0072](0072-web-colours-only-ux-tokens.md), [architecture §13](../architecture.md#13-repository-layout), [ux-design §3.2](../ux-design.md#32-website-landing-page)

## Context

ADR 0013 planned a mobile-first website that could do everything a client
does in the app (invite accept, request to join, booking, messages, account),
so Android friends and people without the app were served. Building every
client screen twice doubles the UI work and the test surface for a one-chair
studio whose owner and most clients use iPhones. On seeing the first web
screens, the owner decided that all client and owner use happens in the iOS
app, and accepted that Android users cannot join in v1.

## Decision

- The website is a **landing page** for the iOS app. `/` shows the studio's
  name (from Settings), "Book with {owner} — by invitation.", a short "how it
  works" (a friend invites you, get the app, book), and a "Download on the App
  Store" badge linking to `APP_STORE_URL`. Until that variable holds an
  `https://apps.apple.com/…` link, the badge is shown disabled with "Coming soon
  to the App Store" (`src/lib/appStore.ts`).
- **No web sign-in, onboarding, booking, messages or account in v1.** No page
  reads a session. The JSON API is unchanged; only the iOS app calls it.
- **Links opened without the app.** `/i/[code]` and `/m/[id]` remain the
  universal-link URLs (ADR 0024). Without the app they show the landing layout
  with one focused message, the download badge, and "After installing, tap
  your link again."
  - `/i/[code]` says only what the invite preview says (ADR 0037), read
    server-side through `previewInvite` in `src/lib/invites.ts` (the same
    function as `POST /api/v1/invites/preview`). `src/lib/invitePreview.ts`
    is a thin wrapper: it refuses codes that can't be ours, counts in the one
    `INVITE_PREVIEW_LIMIT` bucket (`src/lib/rateLimit.ts`, 30 an hour per IP,
    shared with the API), and turns over-the-limit and database errors into
    `{valid:false}`.
  - A usable link shows "{first name} invited you to book with {owner}." The
    name is checked by the strict person-name rule (`firstNameForText`); a
    name that fails it shows "You're invited to book with {owner}." instead.
  - Every other case (unusable link, over the limit, database down) shows one
    neutral message, the same bytes each time: "We couldn't check this invite
    right now. Try again in a little while, or ask your friend to send it
    again." It blames neither the link nor the reader, since the page can't
    say which case it is.
  - `/m/[id]` never looks the id up and says only "Open this in the {studio}
    app".
  - Both pages send `Referrer-Policy: no-referrer` (meta), and the badge link
    sets `referrerpolicy="no-referrer"`, so the code never reaches Apple.
- `/privacy`, `/terms` and `/support` are public, clearly marked placeholder
  pages until the owner's final text: Apple needs these URLs for review.
- `/dev/*` stays as it is (dev only, ADR 0058).
- Layout: the root layout no longer imposes the 480px column. `Screen` carries
  it (app-style pages, 404, `/dev/ui`); the landing frame is up to 64rem wide
  with a two-column hero from 768px. Colours stay tokens only (ADR 0072): the
  badge is `ink` on `bg`, which is Apple's black badge in light mode and its
  white badge in dark mode.

## Consequences

- Positive: one client UI to build, test and keep in step; no web session,
  CSRF or cookie surface in production use; the website is fast and static in
  spirit.
- Negative: Android users and anyone who will not install the app cannot join
  in v1. An invite link opened on a phone without the app is an install step
  (the "install wall" ADR 0024 avoided).
- Follow-ups: PRD §11 still describes a full client website and needs the
  owner's update. Set `APP_STORE_URL` in Vercel once the app is listed. Replace
  the placeholder legal pages before submission (S13.x). Web sign-in (S3.2) and
  the web booking/account stories (S9.9, S12.x) are no longer needed as
  written. The web session cookie, the Origin check and `/api/dev/signin`'s
  cookie stay: they cost nothing and keep a web client possible later.

## Alternatives considered

- **Full client website (ADR 0013 as written):** serves Android, but doubles
  the client UI for a handful of users the owner chose not to serve in v1.
- **Landing page with web sign-in only (invite accept and request on the
  web, booking in the app):** still needs sign-in, phone, terms and the session
  machinery on the web, for a flow that ends in "get the app" anyway.
- **No website at all:** Apple requires public privacy and support URLs, and
  invite and confirmation links need somewhere to land without the app.
