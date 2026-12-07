# Architecture

> Sections marked "per ADR 0110" describe the target state (iPhone only, Apple sign-in only, no phones, no SMS, the address window); the code catches up PR by PR. There is no AI ([ADR 0111](adrs/0111-deterministic-only-no-ai.md)).

How Nail Spa is built, and why. [PRD.md](PRD.md) says **what**; this file
records the **how**: each decision, the reason for it, and what it rules out.
When code and this file disagree, fix one of them in the same PR.

Patterns, and their lessons, come from Roughly (`../nutrition-coach`), the
company's live SwiftUI + Next.js app. Where a section says "Roughly lesson",
the reasoning is in `../nutrition-coach/docs/architecture.md`.

**The guiding rule:** this is a one-chair studio with perhaps fifty clients.
Choose the option with fewer moving parts unless the PRD needs the other one.

---

## 1. System overview

*Per ADR 0110.*

```
                       ┌──────────────────────────┐
  iPhone clients ────▶ │  SwiftUI app (one app)   │  owner mode / client mode,
  Yoyo (owner)  ─────▶ │  ios/  XcodeGen          │  chosen by `role` from /me
                       └────────────┬─────────────┘
                                    │ HTTPS, Authorization: Bearer <session>
  any browser          ┌────────────▼─────────────────────────────────────────┐
  (no sign-in) ──────▶ │ Next.js on Vercel (one project, one deployment)       │
                       │  ├─ website: landing page /, /i/<code>,               │
                       │  │   /privacy, /terms, /support, AASA (ADR 0110)      │
                       │  ├─ /api/v1/*   JSON API used by the iOS app          │
                       │  ├─ /api/cron/tick   hourly, Vercel Cron              │
                       │  └─ src/lib/*   all rules live here (pure + tested)   │
                       └──┬──────────────────┬───────────────┬─────────────────┘
                          │ Prisma           │               │
                ┌─────────▼───┐        ┌─────▼────┐    ┌─────▼─────┐
                │ Postgres    │        │ APNs     │    │ Apple     │
                │ (Neon via   │        │ HTTP/2,  │    │ JWKS: ID- │
                │ Vercel      │        │ .p8 key  │    │ token     │
                │ Marketplace)│        │          │    │ verify;   │
                │ prod + dev  │        │          │    │ revoke on │
                │ branches    │        │          │    │ deletion  │
                └─────────────┘        └──────────┘    └───────────┘
```

| Piece | Decision | Why | Rejected |
|---|---|---|---|
| iOS | One SwiftUI app; mode decided by the server's `role`. iPhone only, and the only client | One binary to review and ship; Yoyo can't "switch into" being a client by accident | Separate owner app (two App Store records, two reviews) |
| Web | The App Store landing page, the legal pages, the invite page `/i/[code]` ("Get the app") and the AASA file, in the **same** Next.js App Router project as the API ([ADR 0091](adrs/0091-website-is-a-landing-page-ios-only-client.md), [ADR 0110](adrs/0110-iphone-only-apple-sign-in-no-phone-no-sms.md)); Tailwind 4 + our own components | One deploy, one domain | A separate SPA (CORS, second deploy); shadcn/ui (see Website UI) |
| API | `/api/v1/*` route handlers, used by the iOS app. **All mutations go through these routes**; no Server Actions | One authorization surface and one CSRF story. Server Components may *read* through the same `src/lib` query functions | Server Actions for the web + routes for iOS (two write paths to keep in agreement) |
| DB | Postgres on Neon via the Vercel Marketplace, Prisma 6 | Roughly's stack; Neon branches give previews their own database cheaply | Supabase/Firebase (a second platform to learn) |
| Notifications | APNs push plus an in-app record (a system line in the client's thread), §9 | One channel for an iPhone-only pool; no A2P registration, per-message cost or SMS pumping ([ADR 0110](adrs/0110-iphone-only-apple-sign-in-no-phone-no-sms.md)) | Twilio texts and Verify codes (superseded ADR 0049) |
| Push | APNs direct, token-based `.p8` (`src/lib/push.ts`, from Roughly) | Already written and tested; no third party | Firebase Cloud Messaging |
| AI | **None.** The request card summary and the evening briefing are fixed templates over facts computed in code (§7, [ADR 0111](adrs/0111-deterministic-only-no-ai.md)) | The app doesn't need a model, and sending client data to one needs in-app consent under App Review 5.1.1(i)/5.1.2(i) | Claude via `@anthropic-ai/sdk` with a monthly $ ceiling (superseded ADR 0052) |
| Jobs | One hourly Vercel Cron, `/api/cron/tick` | One entry point, idempotent jobs, DST-proof | A queue/worker service; one cron per job |
| Email and SMS | **None** | Invite links go through the inviter's own share sheet (§5.3) | An email or SMS provider just for invites |

### Website UI

**Decision: Tailwind CSS 4, the UX tokens as CSS custom properties, our own
plain components. No shadcn/ui in v1.**

- The colour, type, radius and spacing tokens from [ux-design.md](ux-design.md)
  are defined once as CSS custom properties in `src/app/globals.css` and mapped
  into Tailwind with `@theme`, so classes like `bg-surface` or `text-accent`
  read the same values the iOS `Theme` holds. Dark mode redefines the custom
  properties, not the classes.
- Components are semantic HTML in small React components of our own
  (`src/components/`): button, field, card, slot grid, message bubble. Native
  elements first (`<button>`, `<input>`, `<dialog>`), which gives keyboard and screen-reader behaviour for free.
- **Rejected: shadcn/ui.** The site is a handful of mobile screens. shadcn
  brings a large token theme and a component tree to own, and Roughly removed
  it after its theme became dead weight (see the header of
  `../nutrition-coach/src/app/globals.css`: "a hundred-odd design tokens ...
  for components that no longer exist"). If a genuinely complex widget appears
  (an accessible combobox, say), add that one component then, mapped onto our
  tokens, rather than adopting the kit.

**The website is a landing page (S5.2, [ADR 0091](adrs/0091-website-is-a-landing-page-ios-only-client.md); reduced per ADR 0110).**
All client and owner use is in the iOS app, and every client has an iPhone;
there is no web sign-in, onboarding, booking, joining, messages or account.
The web session cookie and CSRF check stay in `apiAuth.ts` (ADR 0110, Q13)
but no page reads a session. Public pages, and nothing else:

- `/`: the App Store landing and marketing URL. Studio name and mark, "Book
  with {owner} — by invitation.", how it works in three steps, and the
  "Download on the App Store" badge (`AppStoreBadge`). It links to
  `APP_STORE_URL` once that is an `https://apps.apple.com/…` link
  (`src/lib/appStore.ts`); until then it is shown disabled with "Coming soon
  to the App Store".
- `/i/[code]`: the invite link opened without the app, which says "Get the
  app". The landing layout with one message, the badge, and "After
  installing, tap your link again." It reads `previewInvite`
  (`src/lib/invites.ts`) through the thin wrapper `src/lib/invitePreview.ts`
  and names the inviter's first name only when the link is usable and the
  name passes the person-name rule (else "You're invited…"). Unusable links,
  too many tries and database errors all get one neutral message (ADR 0037).
  It sets `no-referrer`.
- `/privacy`, `/terms`, `/support`: placeholder text pages (`LegalPage`)
  until the owner's final wording; `/terms` shows the live studio terms. Each
  names the developer and operator, Thomas Gooch, from `src/lib/contact.ts`
  (`DEVELOPER`); `/support` links `SUPPORT_EMAIL` (launch runbook, §8.5).
  `/privacy` lists what the server really keeps (Sign in with Apple name,
  email and user ID, the APNs token, visits and payments, messages and
  record lines, the invite tree, join requests and answers, Yoyo's notes,
  reports, IP addresses for the rate limits), the real processors (Apple
  sign-in and APNs, Vercel, Neon, Resend for the report email, Google's
  Gmail for the support inbox) and what deletion removes, keeps and revokes
  (S13.1). Deletion doesn't yet scrub the copies in Yoyo's briefings or in
  frozen join-request cards (#188), so the page says copies may stay in her
  private records; change that sentence when #188 lands. Its one "What we don't do"
  section (`src/app/privacy/neverCollected.ts`) is the only place the site
  names phone numbers, texts or AI, and only to deny them; the page test
  checks the rest of the page never does. `/terms` says objectionable
  messages aren't allowed and can be reported, and `/support` says how to
  report and where Delete account is (App Store guideline 1.2, ADR 0116).
  Change these pages with any change to what is stored or who processes it.
- `/.well-known/apple-app-site-association`: the AASA file, `/i/*` only,
  for the app ID `<APNS_TEAM_ID>.dev.myhumblecoder.nailspa` (`src/lib/aasa.ts`).
  While `APNS_TEAM_ID` is unset or not a ten-character team ID it answers a
  bare `404`: no file beats a file naming the wrong app, which iOS would cache.
- Components: `SiteFrame` / `Landing` / `HowItWorks` (`src/components/Landing.tsx`),
  `StudioMark`, `AppStoreBadge`, `LegalPage`. Names come from Settings through
  `src/lib/studioNames.ts`, which falls back to the schema defaults if
  Settings can't be read. Every value is read per request (`connection()`).

`/m/[id]` is deleted: no text links to a confirmation any more (§9), and
`links.webPath` holds only `invite`.

What exists (S5.1):

- **Tokens** (`src/app/globals.css`): the 13 colours under the ux names in
  kebab-case (`bg-bg`, `bg-card`, `text-ink`, `text-secondary`, `bg-accent`,
  `text-on-accent`, `bg-accent-wash`, `text-accent-ink`, …), and nothing else
  ([ADR 0072](adrs/0072-web-colours-only-ux-tokens.md)); type `text-title`,
  `text-heading`, `text-body`, `text-emphasis`, `text-caption` in rem; radii
  `rounded-card` (16) / `rounded-control` (12); sizes `min-h-tap` (44),
  `min-h-button` (50), `px-gutter` (16), `max-w-content` (480). Tailwind's 4px
  spacing step gives the 4/8/12/16/24/32 scale; `tabular-nums` for times and
  prices. `globals.test.ts` checks every value and contrast pair.
- **Layout** (`src/app/layout.tsx`): no width of its own since S5.2;
  `Screen` is the centred 480px column with a 16px gutter, and the landing
  frame is up to 64rem wide. The title comes from `Settings.studioName`, read per request
  (`connection()`, `getSettingsCached`, so pages reuse the same read), so every
  page renders dynamically and the build needs no database. If Settings can't
  be read, the title falls back to "Yo Candy Nails" (`DEFAULT_STUDIO_NAME`)
  rather than failing the page.
  Turning on `cacheComponents` means revisiting this runtime metadata read.
- **404s** use `src/app/not-found.tsx` (a `Screen`, so one `h1`).
- **Components** (`src/components/`): `Button` (primary / secondary / text /
  danger; `buttonClasses()` for links), `Field` (label, hint, error wired with
  `aria-describedby`/`aria-invalid`), `Card`, `Banner` (info / error / offline),
  `BottomNav` (one nav landmark: bottom tabs on phones, top bar from 768px;
  Invite absent for level 2), `Screen` (the page's `<main>` and only `<h1>`).
  Icons from `lucide-react`, imported one by one, always `aria-hidden` beside a
  word.
- **`/dev/ui`** (dev tools only, ADR 0058) shows every component and token to
  check both themes by eye.

### Environments

| | Database | `VERCEL_ENV` | Schema push |
|---|---|---|---|
| Local | Docker Postgres on `localhost:5433` (`docker-compose.yml`) | unset | `pnpm db:reset` (or `pnpm db:push`) by hand |
| Preview (PR branches) | **Neon dev branch**, its own `DATABASE_URL` scoped to *Preview* in Vercel | `preview` | never |
| Production (`main`) | Neon main branch | `production` | `scripts/vercel-build.mjs` |

**Previews must never see production's `DATABASE_URL`** (PRD §10, Roughly
lesson). With the Neon Marketplace integration, set the production variable to
the *Production* scope only and a separate dev-branch URL to *Preview*. Check
both scopes after installing the integration; its default can attach one URL to
every environment.

---

## 2. Authentication

### 2.1 One session model for app and web

**Decision: thin, custom OIDC — verify Apple's ID token ourselves, then
mint a row in our own `Session` table.** The iOS app gets the token back as a
bearer credential (Keychain). The cookie path below stays in the code (ADR
0110, Q13) so a web client stays possible, but no page uses it in v1. One
`authenticate(request)` in `src/lib/apiAuth.ts` reads `Authorization: Bearer`
first and the session cookie second, and both resolve the same row. It is the
only way in: there is no second, bearer-only path.

- Tokens are 256-bit random; the table stores **`sha256(token)`** (`tokenHash`),
  so a database leak is not a list of live sessions. `apiAuth.ts` (copied from
  Roughly, which stores tokens plain) must be updated to hash on create and on
  lookup.
- 30-day expiry, enforced at read time (Roughly). Sign-out deletes the row.
  Removal and deletion delete all the user's rows, signing every device out.
- Cookie: `__Host-ns_session`, `HttpOnly; Secure; SameSite=Lax; Path=/`, no
  `Domain`, `Max-Age` 30 days (`sessionCookie`, `sessionCookieName`). The
  `__Host-` prefix makes the browser refuse a cookie of that name set by a
  subdomain or with a `Domain`, so nothing else can plant or shadow a session
  ([ADR 0073](adrs/0073-host-prefixed-session-cookie.md)). Only when `APP_URL`
  is `http://localhost` / `127.0.0.1` is it plain `ns_session` without
  `Secure`, since Safari will not store a `Secure` cookie there (and `__Host-`
  requires `Secure`). The server reads only the name its environment sets.
- Sign-out with an unknown or expired cookie answers 401 *and* clears the
  cookie, so a browser stops sending a dead session, but only when the
  request carried the session cookie and its `Origin` is `APP_URL`'s. A
  cross-site `Lax` form POST arrives without the cookie, and clearing on that
  401 would sign the visitor out of their live session.
- A request carrying an `Authorization` header is decided by it alone: an
  invalid bearer does not fall back to the cookie. An expired row is deleted
  when presented; a `DELETED` account's session never authenticates. A
  `REMOVED` one does, but `requireSignedIn` refuses it except where a route
  opts in (§3).
- **CSRF:** a mutating request authenticated *by cookie* must carry an `Origin`
  header equal to `APP_URL`. Bearer-authenticated requests are exempt (a
  browser cannot attach the header on its own).

**Rejected: Auth.js (NextAuth) v5.** It would bring its own adapter schema,
cookie/session semantics that differ from the bearer path, account-linking
behaviour we would have to override, and — for Apple — an OAuth *client secret*
that is a JWT Apple lets live at most six months, so sign-in on the web silently
breaks twice a year unless someone rotates it. Roughly removed NextAuth for
similar reasons. The custom path needs **no provider secrets for sign-in**
(the one Apple key we hold is for token revocation on deletion, §10.5).

### 2.2 The one sign-in path

*Per ADR 0110.*

| Client | Provider | How the ID token reaches us | `aud` we accept |
|---|---|---|---|
| iOS | Apple | `ASAuthorizationAppleIDCredential.identityToken` → `POST /api/v1/auth/apple` | Bundle ID `AUTH_APPLE_BUNDLE_ID` |

There is no Google sign-in and no web sign-in: no `/api/v1/auth/google`, no
`/api/auth/*/start` or `/callback`, no `AUTH_GOOGLE_*` or Services ID.

One verifier, `src/lib/identity.ts` (`verifyIdToken`; it replaced Roughly's
`appleToken.ts`): `jose` `jwtVerify` against Apple's JWKS, checking
signature, `iss` (`https://appleid.apple.com`), `aud`, `exp`. Also: RS256
only; `aud` must be exactly our string (no arrays); `iat` no older than an
hour and no more than a minute in the future. An email is used only when
`email_verified` is `true` (Apple sends the string `"true"`). Never echo the
verification error (Roughly). We never redeem Apple's `code` at sign-in, so
sign-in needs no client secret.

### 2.3 Names, emails, and Apple's "first time only"

*Per ADR 0110.*

Apple sends the email on the **first** authorization only, and the name only to
the app (`credential.fullName`), also only the first time. So:

- Identity is `(provider, sub)` on `Account`, never the email.
- **Where the name comes from:** Apple's `fullName` at first authorization
  (the iOS app sends it with the token on every sign-in, and the server keeps
  the first one that passes `personName` with a minimum of 1; it is unsigned
  request text that Yoyo's pushes quote, so a name with a bidi override, a
  link, digits or a line break is not kept). If it is missing, the terms
  screen asks for it: required, prefilled with any name the server already
  holds, text-safe per `personName` (1–60), and saved with
  `PATCH /api/v1/me` before accepting.
- **The server enforces it**: `POST /api/v1/terms/accept` answers
  `409 {error: "needs_name"}` while the caller's name is null, so the app
  sends `PATCH /api/v1/me {name}` first, then accepts. Redeem and the join
  request answer the same `409 needs_name` (both already need the terms, so
  only a row that accepted them before this rule can reach it), so no path
  admits a nameless member. `Invite.inviteeName` is only the inviter's
  label, which Yoyo sees; redeem never writes the name. There is no separate
  name stage: `me.stage` stays `needs_terms` and `me.name` is `null`.
- If Apple sends no email for a brand-new `sub`, sign-in still succeeds.
  **Unlike Roughly, an email is not required**: the identity is the Apple
  `sub`.
- Never auto-link by email. Relay addresses make it unreliable, and linking an
  account on an unverified email claim is an account-takeover path. The
  owner bootstrap (§2.4) promotes the signing-in user by email; it never
  links or merges two users.

<a id="24-account-linking-the-phone-is-the-person"></a>
### 2.4 Owner bootstrap

*Per ADR 0110.*

Phones no longer link accounts: one person is one Apple `sub`, and a second
Apple ID is a second, new person.

The owner is bootstrapped at sign-in. While **no `OWNER` exists**, the first
user whose Apple-verified email equals `OWNER_EMAIL` (both normalised,
lower-cased) becomes `OWNER`, `ACTIVE`, depth 0. When Yoyo signs in with Hide
My Email, the relay address can't match, so the fallback is `OWNER_APPLE_SUB`,
compared with the token's `sub`. The check and the promotion run under one
Postgres advisory lock (`OWNER_BOOTSTRAP_LOCK` in `src/lib/ownerBootstrap.ts`;
`accountLink.ts` went with the phone step), so two sign-ins at once can't both
become owner. Under it the user's row is locked `FOR NO KEY UPDATE`, as
account deletion locks it, so a deletion and a promotion of the same person
never interleave and deletion needs no advisory lock of its own (§5.1). Once
an owner exists (any `OWNER` row, a tombstone included) both variables are
inert. An unverified email never matches; the email kept from the first
sign-in counts too, since Apple may not send it again. A removed or deleted
user is never promoted, and a promoted user's own join request, if any, is
deleted. `Account` keeps `@@unique([provider, providerAccountId])`.

### 2.5 Admission state machine

*Per ADR 0110.*

The server computes one **stage** from `status`, `termsVersion` and the join
request (`admissionStage()` in `src/lib/membership.ts`, pure, unit-tested).
`GET /api/v1/me` returns it, and the app renders the screen for that stage,
nothing else.

```
 sign in (Apple)
        │
        ▼
  needs_terms ──(name if missing + accept vN)──────────────────────▶ ┐
                                                                     │
        ┌────────────────────────────────────────────────────────────┘
        │ status=PENDING                          status=ACTIVE
        ├── holds an invite code ─(redeem)──────────────────────────▶ active
        │                                                              │ ▲
        ├── no code: needs_door ─(Request to join)─▶ request_pending   │ │ terms
        │                                              │      │        │ │ re-accepted
        │                            owner approves ───┘      │        ▼ │
        │                            (depth 2) ─────▶ active  │    needs_terms
        │                                                     │   (new version)
        │                       owner declines / filtered ────┴──▶ request_declined
        │
  status=REMOVED ──▶ removed (neutral message, nothing else)
  status=DELETED ──▶ (no sessions exist; a new sign-in is a new person)
```

- **Precedence in `admissionStage()`:** `REMOVED`/`DELETED` → `removed`
  first; then terms below `Settings.termsVersion` → `needs_terms` (owner
  included); then `ACTIVE` → `active`; a `PENDING` user is `needs_door` with
  no request, `request_declined` when `DECLINED`, else `request_pending`
  (`FILTERED` looks live until it is declined; `APPROVED` alone never admits —
  only `status ACTIVE` does). There is no `needs_phone` stage; a user who was
  at it (local or preview data only) simply moves on to the next stage.
- **Withdrawing** (`DELETE /api/v1/join-request`, [ADR 0119](adrs/0119-early-request-decisions-withdraw-and-request-cap.md)): a requester at
  `request_pending` may take the request back while `me.canWithdrawRequest`
  (under three requests sent), which deletes it and puts them back at
  `needs_door` to send a corrected one. `request_declined` is final.
- **Order follows the PRD:** sign in → terms → admitted. An invite code is
  held by the app until then (in memory, from the universal link) and redeemed
  by `POST /api/v1/invites/redeem` as the last step.
- **A new terms version** moves an `ACTIVE` member back to `needs_terms`; every
  `ACTIVE`-only route checks the stage, not just the status.
- **The owner** is bootstrapped at sign-in by `OWNER_EMAIL`, or
  `OWNER_APPLE_SUB` (§2.4).

---

## 3. Authorization

Two helpers, used by every route, and nothing else decides access:

```ts
const user = await requireMember(request)  // signed in AND stage === 'active'
const owner = await requireOwner(request)  // the above AND role === OWNER
```

Plus `requireSignedIn` for the few pre-admission routes (me, terms, invite
redeem, join request). They return a `Response` (401/403) or the user,
and every handler opens with the same two lines, before anything else is
awaited:

```ts
const user = await requireMember(request)
if (user instanceof Response) return user
```

`requireSignedIn` refuses a `REMOVED` member (403 `forbidden`) unless the
route passes `{ allowRemoved: true }`: only `GET /me` (so the app can show the
neutral screen), sign-out and `DELETE /me` do
([ADR 0074](adrs/0074-removed-members-refused-by-default.md)).

Two tests parse every `route.{ts,tsx,js,jsx,mjs,cjs}` under `src/app/api/v1`
with the TypeScript parser (`src/lib/routeGuards.ts`): owner routes must open
with `requireOwner`, every other v1 route with one of the three guards, except
the signed-out handlers listed by file and method in `memberRoutes.test.ts`
(sign-in, invite preview). The handler's first statement must be
`const x = await guard(request…)` and its second
`if (x instanceof Response) return x`; the guard must be imported under its
own name from `@/lib/authz` and bound nowhere else in the file. Anything else
fails: work before the guard, a guard that is conditional, in `try`, in a
helper or a nested function, a wrapped or expression-bodied handler, any
HTTP-method export whose body the parser cannot see (`let`/`var`,
destructuring, `export { }`, re-exports, `export *`, `export import`), any
other exported statement it does not recognise (class, namespace, enum), any
later write to a method name (assignment, destructuring, `++`/`--`,
`exports.GET =`), and a `Response` or guard name bound anywhere else in the
file. The guards' 401/403 responses carry `cache-control: private, no-store`.

The walk catches honest mistakes. It is **not a security boundary** against
someone who can write route files: they could call an unguarded function
imported from elsewhere, or patch modules at run time. That is what review is
for. Known passes, harmless because Next.js never calls them as handlers:
`export default …`, type-only exports (`export type`, `export interface`), and
exports whose names are not HTTP methods.

**Owner data never reaches a client route.** Enforced three ways:

1. **Location:** everything owner-only is under `src/app/api/v1/owner/**`. A
   test walks that directory and fails unless each exported handler in every
   `route.ts` there opens with the `requireOwner` idiom above.
2. **Shape:** client routes return DTOs built by `src/lib/dto.ts`, using
   explicit Prisma `select`s, never a raw row. A test asserts the client DTOs
   cannot contain `invitedBy`, `notes`, `depth`, `noShowCount`, `phone`,
   `secretPhrase`, `address`/`addressNote`, or request facts. The address
   window route (below) is the one exception, and it is not a DTO.
3. **Scope:** client queries always filter by the caller's id *and* the
   resource id (`updateMany`/`deleteMany`, Roughly pattern), so another
   client's id answers 404, never 403. "Not yours" and "not there" look the same.

**The address window (per ADR 0110).** The address leaves the server to a
client in exactly one place, `GET /api/v1/bookings/[id]/address`, and only
inside the window. The owner sees it in Settings (`GET owner/settings`).

- **The rule** is pure, in `src/lib/addressWindow.ts`:
  `canShowAddress(booking, now, settings)` is true only when an address is
  set, the booking is confirmed (`status` `BOOKED`, or `COMPLETED` with the
  studio date today equal to the visit date), and studio now (from
  `studioDateAndMinute(now, settings.timezone)`, `now` from `clock.now()`) is
  at or after `REMINDER_HOUR` (17:00) on the day before the visit and on or
  before the visit date (so until 23:59 on the visit day). `REMINDER_HOUR` is
  shared with the `reminders` job (§6.2), so the reminder push and the
  window open together. A visit booked or moved onto tomorrow after 17:00 is
  inside the window at once.
- **The demo account is exempt from the window** (ADR 0110, owner's
  follow-up ruling). For an `isDemo` user, `canShowAddress` is true for any
  upcoming `BOOKED` visit (not `CANCELLED` or `NO_SHOW`, dated today or
  later) at any time of day, whether or not Yoyo has set an address, and the
  route answers the fixed placeholder `DEMO_ADDRESS`. The demo account never
  sees the real address. Real clients keep the strict 17:00 window.
- **The flag.** `bookingDto` carries `canShowAddress` (additive), computed by
  the same function, so the app shows **Show address** only when the route
  would answer.
- **The route.** `GET /api/v1/bookings/[id]/address` opens with
  `requireMember` and scopes the read by the caller's id and the booking id.
  Inside the window it answers `200 {address, addressNote}` (`addressNote`,
  the arrival notes, may be `null`). Every refused case (not the caller's
  booking, missing, not confirmed, before or after the window, no address
  set) is one identical `404 {error: "not_found"}`. Both send `Cache-Control:
  private, no-store`. The handler never logs the address or the response
  body. For the demo account (`isDemo`) it answers `DEMO_ADDRESS` under the
  demo rule above, never the real address.
- **Nowhere else.** No push, in-app record, `.ics`/EventKit event, web page or
  other DTO carries the address. The reminder push says "The address is in
  the app."
- **On the phone** the app holds the address in memory only, clears it when
  the app goes to the background or signs out, never puts it in Add to
  Calendar, and shows neutral copy on a `404`.

---

## 4. API surface

All JSON. `C` = client (active member), `S` = signed in, any stage, `O` = owner,
`—` = unauthenticated. Every write validates its body with `zod`. Error bodies
are `{ error: <code>, message?: <user-facing text> }`; clients branch on `error`,
show `message` (Roughly lesson: a 400 reading "Invalid request" helps nobody).
Exception, the iOS onboarding steps ([ADR 0107](adrs/0107-ios-phone-step-one-code-screen-app-owned-copy-and-resend-wait.md),
whose refusal-copy and `terms_changed` parts stand after ADR 0110): for an
error code the app knows, it shows its own copy from `ErrorCopy.swift`
(ux-design §6.3) and ignores `message`; for a code it doesn't know, it shows
`message`, or the generic line when there is none. A `409 terms_changed`
reloads the terms.

Nothing has shipped, so until the first TestFlight upload (#56) the routes
and fields ADR 0110 removes can simply go; from that upload on, ADR 0019
binds in full.

### Auth and account

*Per ADR 0110.*

| Method & path | Caller | Purpose |
|---|---|---|
| `POST /api/v1/auth/apple` | — (iOS) | `{identityToken, fullName?}` → `{token, expires, me}`. Owner bootstrap (§2.4) runs here |
| `POST /api/v1/auth/signout` | S | Delete this session (and clear the cookie, if one was sent). Optional `{deviceToken}`: also deletes that token if it is the caller's, so the phone stops getting this account's pushes; a missing or malformed one never refuses the sign-out |
| `GET /api/v1/me` | S | `{id, name, role, stage, canInvite, termsVersionRequired, isDemo, bookingPaused, requestSentOn}` (`meDto`; `bookingPaused` is the caller's own no-show pause, never `noShowCount`; `requestSentOn` is the studio date (`"YYYY-MM-DD"`) the caller's own join request was sent, for "Sent Mon 30 Nov", at `request_pending` only (a filtered request included, ADR 0037), else `null`; `canWithdrawRequest` (additive, [ADR 0119](adrs/0119-early-request-decisions-withdraw-and-request-cap.md)) is true at `request_pending` while the caller has sent fewer than `JOIN_REQUEST_CAP` (3) requests, the same whatever the request's status, else `false`). No phone field |
| `PATCH /api/v1/me` | S | `{name}` (text-safe per `personName`, 1–60) → `200` `meDto`; only the name is written. `400 bad_name`. Not for removed members. The terms screen uses it when `me.name` is null (§2.3) |
| `DELETE /api/v1/me` | S | `{confirm: "DELETE", appleAuthorizationCode?}` → `200 {ok: true}` once the tombstone is committed (§5.1). `400 confirm_required` without that exact `confirm`; `400 owner_cannot_delete` for the owner; a removed member may delete. An Apple code that isn't a string (≤ 2048 characters) is ignored, not refused; Apple's tokens are revoked in `after()`, once the answer is sent, best effort (§10.5, [ADR 0105](adrs/0105-account-api-deletion-details-and-apple-revoke-ledger.md)) |
| `GET /api/v1/terms` | S | `{version, studioTerms, platformTermsUrl: "/terms", privacyUrl: "/privacy"}` (`termsDto`), `private, no-store`. Any stage except removed |
| `POST /api/v1/terms/accept` | S | `{version}` (an integer, else `400 invalid_version`); must equal `Settings.termsVersion`, else `409 {error: "terms_changed", version}` with the current one. `409 {error: "needs_name"}` while `me.name` is null: the app saves the name with `PATCH /api/v1/me` first (§2.3). Stores `termsVersion` and `termsAcceptedAt` (from `clock.ts`) and answers with the `/me` DTO, so the next stage renders at once. Re-accepting the version already on record keeps the first `termsAcceptedAt`. The owner is not exempt ([ADR 0034](adrs/0034-versioned-terms-acceptance.md)) |

There is no Google route, no web sign-in route, and no `phone/start` or
`phone/check`.

### Getting in

*Per ADR 0110.*

| Method & path | Caller | Purpose |
|---|---|---|
| `POST /api/v1/invites/preview` | — | `{code}` → `{valid: false}` or `{valid: true, inviterFirstName}`; nothing else, so expired, used, revoked, unknown and removed-inviter codes look the same ([ADR 0037](adrs/0037-no-enumeration.md)). POST so the code stays out of logs. `400 invalid_body` without a string code; `429 too_many_requests` over `invite-preview:ip` (30/h) |
| `POST /api/v1/invites/redeem` | S | `{code}` → `200 {stage, me}`: admit at inviter depth + 1. Needs a **PENDING** redeemer, terms accepted (else `409 needs_terms`), a name (else `409 needs_name`, §2.3), and an `ACTIVE` inviter. **The first redeemer wins**: no phone is compared, and the redeemer's name is left as it is. After the commit Yoyo gets an owner push naming the new member and the inviter (§9). An already-admitted redeemer gets a no-op `200` with their current stage: the invite stays unused and their depth, `invitedById` and `joinedVia` never change. Any failure (expired, used, revoked, unknown, or the inviter removed) is one `403 {error: "invite_not_valid", message}`, shown as the same generic copy ([ADR 0090](adrs/0090-invite-redeem-transaction-and-who-gets-the-text.md)) |
| `GET /api/v1/invites` | C | `{invites: [{id, name, state, expiresAt}], inviteTtlDays}` (`inviteDto`), newest first; state `sent` / `joined` / `expired` / `revoked`. `inviteTtlDays` is the studio's `Settings.inviteTtlDays`, so the Invite tab can say how long a link lasts before the first one exists (ux-design §4.1a); a studio setting, not owner-only, and the same for every member |
| `POST /api/v1/invites` | C (depth < 2) | `{name}` → `201 {invite, link}`: returns the link once, for the share sheet. Nothing is sent. A `phone` key is ignored, not refused. `403 cannot_invite` (level 2), `400 bad_name` (name must pass `personName`), `429 too_many_invites` (`invites:create:user`, 10/day). The row stores `toPhone: ""` (the column stays required, schema additive only) |
| `DELETE /api/v1/invites/[id]` | C | Revoke my unused invite → `200 {invite}`; anyone else's, used or unknown → one `404 not_found` |
| `POST /api/v1/join-request` | S (needs_door) | `{phrase, name, knownMembers: [a, b]}` → always `202 {stage: "request_pending"}`. A caller whose own name is still null gets `409 needs_name` instead, before anything is counted or stored (§2.3; it depends only on their own row). Each stored request counts on `User.joinRequestCount`; one past the cap (3) is stored `FILTERED` with the same `202` ([ADR 0119](adrs/0119-early-request-decisions-withdraw-and-request-cap.md)) |
| `DELETE /api/v1/join-request` | S (request_pending) | Withdraw my pending request so I can send a corrected one ([ADR 0119](adrs/0119-early-request-decisions-withdraw-and-request-cap.md)): deletes it (its confirmations cascade) → `200 {stage: "needs_door"}`, byte for byte the same whether it was `CONFIRMING`, `WITH_OWNER` or `FILTERED`, and for a double tap with nothing left to withdraw. `409 {error: "request_limit", message}` once I have sent 3 requests (`me.canWithdrawRequest` false; the request stays), `409 {error: "not_pending", stage, message}` at any other stage (a decline is final), `401 signed_out`. Both refusals depend on my own row only. `private, no-store` |
| `GET /api/v1/confirmations` | C | `{confirmations: [{id, requesterName, askedAt}]}`, oldest first: my unanswered asks on requests still `CONFIRMING` and before their deadline. Only the requester's name as typed; never the other named member, the phrase result or match confidence |
| `GET /api/v1/confirmations/[id]` | C | `{id, requesterName, state}`; `state` is `answered` once I answered, else `closed` if the request left `CONFIRMING` or its deadline passed, else `open` ([ADR 0094](adrs/0094-vouch-answers-once-while-confirming.md)). Anyone else's id, or one whose request was deleted, is the same `404 not_found` |
| `POST /api/v1/confirmations/[id]` | C | `{answer: YES/NO, note?}` (note ≤ 280, trimmed; only Yoyo reads it) → `200 {id, requesterName, state: "answered"}`. Only the matched member (`memberId` = caller, else `404 not_found`); `409 already_answered`; `409 closed` once sorted or past the deadline; `400 invalid_body`. The last matched answer moves the request to `WITH_OWNER` after the response (`maybeHandToOwner`) |

### Booking

*Per ADR 0110* for the address window, the record lines and the notices.

| Method & path | Caller | Purpose |
|---|---|---|
| `GET /api/v1/studio` | C | `{studioName, ownerName, timezone, dayStartMinute, dayEndMinute, slotStepMinutes, bookingWindowDays, venmoHandle}` (`studioDto`). No address, no phrase |
| `GET /api/v1/services` | C | Active menu in `sortOrder`: `{services: [{id, name, priceCents, durationMinutes}]}` (`serviceDto`) |
| `GET /api/v1/availability?from&to&excludeBookingId?` | C | `{dates: [{date, state: "bookable" \| "closed" \| "taken"}], menuFits}` for every date from tomorrow to the window end (`from`/`to` optional, clamped to that range; not a real `YYYY-MM-DD` → `400 invalid_date`). `closed` wins over `taken`. A day where no active service fits at any start (empty menu, or every service longer than the day) is `closed` too: no dead-end days. `menuFits` (boolean, added for issue #197; older builds ignore it) is `false` exactly then, so the app says Yoyo isn't taking bookings yet rather than "fully booked"; only the flag, never the reason ([ADR 0120](adrs/0120-empty-menu-signal-for-clients-and-owner.md)). Never who holds a day. `excludeBookingId` frees that booking's day only if it is the caller's own (changing a visit); any other id changes nothing |
| `GET /api/v1/availability/[date]?excludeBookingId?` | C | `{date, starts: [{minute, serviceIds}]}`: start times for that date, each listing the active `serviceIds` that fit (end by close), in menu order; a time no service fits is left out. Matches the UX order day → time → service ([ADR 0067](adrs/0067-booking-order-day-time-service.md)). A date that isn't bookable (closed, taken, nothing on the menu fits, today, past, outside the window, not a date) → one identical `404 {error: "not_bookable"}`. Error responses are `private, no-store` like the successes |
| `GET /api/v1/bookings` | C | `{upcoming, past}` of `bookingDto` `{id, date, startMinute, serviceName, durationMinutes, priceCents, status, paid, canPay, canChange, canShowAddress}`: upcoming = `BOOKED` from today, soonest first; past = the rest, latest first (50). `canShowAddress` is the address window (§3). Never the address itself |
| `GET /api/v1/bookings/[id]/address` | C | Inside the window (§3): `200 {address, addressNote}`. Every refused case: one identical `404 {error: "not_found"}`. `private, no-store`; never logged; the demo account gets `DEMO_ADDRESS` for any upcoming `BOOKED` visit, at any time (§3) |
| `POST /api/v1/bookings` | C | `{serviceId, date, startMinute}` → `201 {booking}`. Refusals `{error, message}`: `403 booking_paused`, `409 max_upcoming`, `409 day_closed`, `409 day_taken` (also a lost race on the unique index), `400 too_long_for_start`, `400 outside_window`, `400 service_unavailable`, `400 invalid_body`, `403 forbidden` |
| `PATCH /api/v1/bookings/[id]` | C | Any of `{serviceId, date, startMinute}` → `200 {booking}`; the old day stays held until the new one is won. Moving never counts the visit itself against `maxUpcoming`. Not mine or missing → `404 not_found`; today → `409 same_day_change`; cancelled/past → `409 not_changeable` ([ADR 0077](adrs/0077-client-booking-writes-keys-and-upcoming.md)) |
| `DELETE /api/v1/bookings/[id]` | C | Cancel (by `CLIENT`, day freed) → `200 {booking}`; same 404/409s as `PATCH` |
| `GET /api/v1/messages?before=<id>` | C | My thread with Yoyo → `{messages: [{id, body, fromOwner, system, createdAt}], hasMore}` (`messageDto`, no `readAt`), 50 a page, newest last; `system` (additive) marks an in-app record line (§9); `before` not in my thread → `400 invalid_before`. Marks Yoyo's messages read. The owner → `403 forbidden` ([ADR 0093](adrs/0093-messages-api-reply-text-and-read-state.md)) |
| `POST /api/v1/messages` | C | `{body}` (1–2000 characters, trimmed) → `201 {message}`; pushes Yoyo (`message:<id>`). `400 invalid_body`; the owner → `403 forbidden`; an account deleted while the post was in flight → `401 signed_out` |
| `POST /api/v1/reports` | C, O | Report a message (§8.6, [ADR 0113](adrs/0113-reporting-is-messages-only-yoyo-moderates-removal-blocks.md)): `{messageId, reason?}`, `reason` one of `offensive`, `harassment`, `spam`, `other` → `200 {ok: true}`, also for a repeat (one row per reporter and message). A client may report Yoyo's messages in her own thread; Yoyo any client's message. Missing, in another thread, your own, or a system line → one identical `404 {error: "not_found"}`. `400 invalid_report`; over 20 a day → `429 too_many_reports`, counted before any lookup. A client's report is emailed to the developer only (`report-email:<reportId>`; the demo account's is marked), and never pushes Yoyo ([ADR 0115](adrs/0115-reports-email-only-demo-reports-emailed-demo-accounts-removable-by-script.md)); hers is a record. `private, no-store` |
| `POST /api/v1/devices` | S | `{token, apnsEnv: "sandbox" \| "production"}` → `200 {ok: true}`. `token` is 32–200 hex characters, stored lower-cased. The token is bound to the caller, never to a user in the body, and moves off whoever had it ("phone wins"); `apnsEnv` picks the APNs host for every send to it ([ADR 0112](adrs/0112-apns-host-per-token-payload-contract-and-build-check.md)). `400 invalid_device`; an account deleted mid-request → `401 signed_out`. Not for removed members |
| `DELETE /api/v1/devices` | S | `{token}` → `200 {ok: true}` whether or not a row went: deletes only the caller's own token. `400 invalid_device` |

### Owner (`/api/v1/owner/*`, all `requireOwner`)

| Method & path | Purpose |
|---|---|
| `GET owner/calendar?from&to` | `{days: [{date, closed, closedNote?, booking?}], menuIssue}` for every date in the range (default today → window end; at most 92 days; `400 invalid_date`, `400 invalid_range`). `menuIssue` is `"no_services"` (nothing active on the menu), `"none_fit_hours"` (no active service ends by close from any start) or `null`: why clients can't book any day, for the prompt to fix the menu ([ADR 0120](adrs/0120-empty-menu-signal-for-clients-and-owner.md)). `booking` is `ownerBookingDto` `{id, clientId, clientName, date, startMinute, serviceName, durationMinutes, priceCents, status, paidAt}`: the visit holding the day, else its latest no-show; never cancelled ones or the demo account's |
| `GET owner/today` | `{date, closed, closedNote?, booking?, notesCount, needsYou: {requests, unpaid: [{bookingId, clientName, priceCents, date}], unreadThreads}, menuIssue}`. `menuIssue` as on `owner/calendar` ([ADR 0120](adrs/0120-empty-menu-signal-for-clients-and-owner.md)). `notesCount` = Yoyo's notes on today's client; `requests` = requests `WITH_OWNER`; `unpaid` = every visit that has happened (ended or completed) and isn't paid, latest first; `unreadThreads` = clients (not the demo account) with a message she hasn't opened (system lines never count as unread, per ADR 0110) |
| `PATCH owner/bookings/[id]` | `{action: cancel\|complete\|no_show\|paid\|unpaid}` → `200 {booking}` (`ownerBookingDto`). Legal moves are `ownerTransition` ([ADR 0083](adrs/0083-owner-booking-actions-and-closing-days.md)): cancel a `BOOKED` visit from today on (pushes the client and writes the in-app record, §9); complete / no-show a `BOOKED` visit whose start time has passed (studio time); `complete` on a `NO_SHOW` undoes a mistaken no-show (count − 1, pause lifted below the limit, day not re-held, nothing sent); paid a `BOOKED` or `COMPLETED` one whose day has come (no prepayment); unpaid any. Anything else `409 bad_transition`; repeating what it already is is a `200` no-op. Unknown id `404 not_found`; bad body `400 invalid_body` |
| `PUT owner/closed-days/[date]` `{note?}`, `DELETE` | Close → `200 {date, closed: true, closedNote?}` / reopen → `200 {date, closed: false}` a day (a range is several PUTs). `409 day_has_booking` while a `BOOKED` visit holds it: Yoyo cancels it first, which tells the client. `400 invalid_date`, `400 invalid_body` (note over 200 characters) |
| `GET owner/clients`, `GET owner/clients/[id]` | List (search by name); detail with notes, invited-by (or "via request (confirmed by X)"), invitees, bookings, no-shows. No phone (per ADR 0110) |
| `POST owner/clients/[id]/notes`, `PATCH/DELETE owner/notes/[id]` | Private notes |
| `POST owner/clients/[id]/remove` | Remove + block (§5.5) |
| `POST owner/clients/[id]/clear-pause` | Clear no-show pause: resets `noShowCount` to 0 and `bookingPaused` to false, and records `pauseClearedAt` ([ADR 0088](adrs/0088-clear-pause-timestamp-and-owner-clients-scope.md)) |
| `GET owner/tree` | The invite tree, nested by `invitedBy`; each node shows its stored `depth`, not its nesting level (an approved requester confirmed by a level-2 member nests three deep but is depth 2, [ADR 0070](adrs/0070-approved-requester-invited-by-first-confirmer.md)) |
| `GET owner/requests?status=with_owner\|confirming\|decided` | `{requests: [{id, name, createdAt, deadlineAt, decidedAt, status, confirmedCount, namedCount, warningsCount, canDecide}]}` (`ownerRequestCardDto`). Default `with_owner`, oldest first; `confirming` (counts from the rows as they stand; Yoyo may decide these too, [ADR 0119](adrs/0119-early-request-decisions-withdraw-and-request-cap.md)); `decided` = Yoyo's decisions in the last 30 days, latest first. `warningsCount` = warnings + similar names. `canDecide` (additive) is true while `CONFIRMING` or `WITH_OWNER`: the app shows Approve and Decline from it. `FILTERED` requests are in none of them, nor is one the cron declined (`decidedAt` null). Other `status` → `400 invalid_status` ([ADR 0097](adrs/0097-owner-request-decisions.md)) |
| `GET owner/requests/[id]` | `{request: {…card, facts, summary, summaryIsAi}}` (`ownerRequestDto`; no phone, per ADR 0110): `facts` as stored with the card (computed live while `CONFIRMING`), without `summarySource`; `summary` is `templateSummary(facts)` once the card is built (null before), never the stored text, and `summaryIsAi` is always `false` ([ADR 0111](adrs/0111-deterministic-only-no-ai.md)). `canDecide` as on the card. Missing, withdrawn or filtered → `404 not_found` |
| `POST owner/requests/[id]/decision` | `{decision: approve\|decline}` (strict: no other keys, no `block`) → `200 {request}`. From `WITH_OWNER`, or early while `CONFIRMING` ([ADR 0119](adrs/0119-early-request-decisions-withdraw-and-request-cap.md); `not_ready` is no longer sent): `409 already_decided`, `409 requester_unavailable` (requester no longer `PENDING`), `404 not_found` (missing, withdrawn or `FILTERED`), `400 invalid_body`. An early decision closes the members' open asks (they count only while `CONFIRMING`), and nothing later cards Yoyo or declines it. Approve admits at depth 2 via `REQUEST` under the earliest YES and pushes "welcome!" with its in-app record (`request-approved:<id>`); decline pushes the neutral line (`request-declined:<id>`) to a still-`PENDING` requester, whose record is the stage screen ([ADR 0097](adrs/0097-owner-request-decisions.md)) |
| `GET/POST owner/services`, `PATCH owner/services/[id]` | Menu, inactive items included; no delete (`active: false`). Duration a positive multiple of 15 and, while active, no longer than the working day; edits never touch bookings' snapshots ([ADR 0046](adrs/0046-booking-snapshots-price-and-service.md), [0085](adrs/0085-owner-settings-edits-never-move-bookings.md)). `400 invalid_service`, `404 not_found` |
| `GET/PATCH owner/settings` | Settings row (phrase, window, address, terms...); the only route that returns the address outside the client's window (§3). PATCH bodies must contain only the changed, editable fields (read-only `termsVersion`/`updatedAt` and unknown keys are refused; `timezone` only unchanged; blank `studioTerms` refused); bounds in [ADR 0085](adrs/0085-owner-settings-edits-never-move-bookings.md), else `400 invalid_settings` with nothing written. New `studioTerms` bump `termsVersion` in the same write, so every member, the owner too, is at `needs_terms` ([ADR 0034](adrs/0034-versioned-terms-acceptance.md)). Never moves or cancels an existing booking. Settings and menu writes each run in one transaction that first locks the Settings row (`FOR UPDATE`), so they serialise and the terms comparison is against the latest text |
| `GET owner/payments?from&to` | Payments log: completed visits (demo account excluded) from `from` to `to` inclusive (at most 366 days counting both ends) with `paid`/`paidAt` and snapshot prices, plus totals (`count`, `totalCents`, `paidCount`, `paidCents`, `unpaidCount`, `unpaidCents`); `400 invalid_range` |
| `GET owner/threads` | Inbox → `{threads: [{clientId, clientName, lastMessage, lastFromOwner, lastSystem, lastAt, unread, canReply}]}`: one row per client with any message, system lines included (not the demo account), unread first, then the latest; the inbox is Yoyo's way into a thread. `lastMessage` (a 100-character preview), `lastFromOwner` and `lastAt` come from the latest line a person wrote, falling back to the latest system line when there is none; `lastSystem` is true exactly when the preview is that system line, so the app doesn't label it "You:" (added for issue #161; older builds ignore it). `unread` counts the client's own unread messages; system lines never count (ADR 0110). `canReply` is false unless the client is `ACTIVE` ([ADR 0093](adrs/0093-messages-api-reply-text-and-read-state.md)) |
| `GET owner/threads/[clientId]?before=<id>` | `{client: {id, name, canReply}, messages: [{id, body, fromOwner, system, createdAt, readAt}], hasMore}`, 50 a page, newest last, system lines included (Yoyo sees the client's in-app record, §9); marks the client's messages read. Not a client → `404 not_found`; `400 invalid_before` |
| `POST owner/threads/[clientId]` | `{body}` (1–2000) → `201 {message}`; pushes the client "Yoyo" with route `/messages` (`message:<id>`); the message itself is the in-app record, and there is no text fallback. Removed or deleted client → `409 client_inactive`; `404 not_found`; `400 invalid_body` |
| `GET owner/briefing?date` | `{date, body, generatedAt, source, narration, notes: [{clientName, notes: string[]}]}`: the evening briefing for `date` (default tomorrow, studio time). `narration` is the template summary of the day's facts (ux-design §6.4) and `source` is always `template` (both names kept for the app, [ADR 0111](adrs/0111-deterministic-only-no-ai.md)); `notes` are Yoyo's own, verbatim; `body` (summary then notes) is kept for compatibility, so don't split it. From today on it is built on demand and brought up to date when the day's facts or notes changed (stored in `Briefing`). A past date is frozen: the stored summary as written (or, for a row the model wrote before ADR 0111, its stored fact lines), or the template with no counts if never briefed, with no write; the current notes are appended either way. A real date more than `bookingWindowDays` ahead, or a malformed one, gets `400 invalid_date` ([ADR 0102](adrs/0102-evening-briefing-facts-notes-and-rebuild.md)) |

### Cron and well-known

| Method & path | Caller | Purpose |
|---|---|---|
| `GET /api/cron/tick` | Vercel Cron, `Authorization: Bearer $CRON_SECRET` | Runs every due job (§6) |
| `GET /.well-known/apple-app-site-association` | — | Universal links for `/i/*` only (per ADR 0110) |
| `GET /api/health` | — | `{ok:true}` after a trivial DB query; used by `scripts/ios-test.sh` and uptime checks |
| `/api/dev/*`, `/dev/*` | — | Dev sign-in, personas, outbox, clock. **404 outside local dev** (§14.3) |

No inbound webhooks in v1.

---

## 5. Data model

The schema is `prisma/schema.prisma`; each model carries a comment saying why.
The invariants that matter:

### 5.1 Membership

- `User.depth ∈ {0,1,2}`; `canInvite = status ACTIVE && depth < 2`. Owner
  invites admit at depth 1, level-1 invites at depth 2, approved requests at
  depth 2 with `joinedVia = REQUEST`. Prisma cannot express a CHECK constraint
  under `db push`, so `src/lib/membership.ts` is the only writer of `depth` and
  its tests cover the bound.
- `invitedById` is permanent and owner-only. For an invite it is the inviter.
  For an **approved request** it is the **first member who confirmed YES**
  (earliest `respondedAt`, a tie going to the lower `JoinConfirmation.id`;
  the request card's `confirmedBy` uses the same order, `byFirstAnswer` in
  `src/lib/requestCard.ts`), with `joinedVia = REQUEST`, so the tree has no
  orphans; Yoyo's UI shows "via request (confirmed by Kara Lee)". If nobody
  confirmed and Yoyo approves anyway, it is `null` and the UI shows "via
  request" ([ADR 0070](adrs/0070-approved-requester-invited-by-first-confirmer.md)).
  Removing a member does not touch the member who invited them, nor their
  invitees.
- **Deletion is a tombstone** (`status = DELETED`). Name, email (and any
  legacy phone), `Account`s, `Session`s, device tokens, messages and notes are
  deleted, upcoming
  bookings cancelled; past bookings stay (Yoyo's payments log) pointing at a
  nameless row; the tree keeps its shape. This satisfies App Store 5.1.1(v)
  (personal data removed) without `SetNull` silently erasing who invited whom.
  `Booking.client` is `onDelete: Restrict` so a hard delete fails loudly.
  `src/lib/deletion.ts` (`deleteAccount(userId, now, {appleAuthorizationCode})`)
  does it in one transaction under the user's row lock (per ADR 0110 the
  phone-claim lock goes with the phone step). It also deletes the person's
  own join request and clears the note on their vouch answers (the YES/NO
  stays), and unbinds the invite they redeemed (`usedById null`, still used;
  `inviteeName`, the inviter's label, stays). Their Apple `sub` is then free:
  signing in again with the same Apple ID is a new person, so a declined
  requester can request again (only removal blocks a `sub`). Writes
  that add something of a user's (messages, devices, vouch answers, join
  requests) share-lock the user row and refuse a `DELETED` one
  (`src/lib/liveUser.ts`), so nothing lands on the tombstone after the wipe.
  Upcoming means what removal cancels (`BOOKED`, not yet
  started), through `bookingService.cancelForRemoval`; Yoyo gets the usual
  "Cancelled" push for each after the commit. `BlockedIdentity` rows are never
  touched. The owner can't delete herself (`owner_cannot_delete`): the
  bootstrap is inert once an owner existed, so the studio would have none
  ([ADR 0105](adrs/0105-account-api-deletion-details-and-apple-revoke-ledger.md)).
- One `JoinRequest` per user at a time (`requesterId @unique`). A pending one
  may be withdrawn (deleted) and sent again; `User.joinRequestCount` counts
  every one stored, and at three the withdraw is refused and a further submit
  is `FILTERED` ([ADR 0119](adrs/0119-early-request-decisions-withdraw-and-request-cap.md)).

### 5.2 Booking

- **One client per day is a database fact**: `Booking.dayHold String? @unique`.
  It equals `date` while the booking holds the day (`BOOKED`, `COMPLETED`) and
  is `null` once `CANCELLED` or `NO_SHOW` (`dayHoldFor`), and always `null` for
  the demo account. A no-show releases the day so Yoyo's record of it never
  blocks a rebooking of that date. Two people booking the same day at once: one insert wins, the other
  gets Prisma `P2002`, mapped to `409 day_taken`. Only `src/lib/booking.ts`
  writes `status` and `dayHold`, together.
- **Today is never bookable**: the window runs from tomorrow to
  `bookingWindowDays` ahead (studio-local). There is no minimum-notice setting
  and no evening cut-off in v1 ([ADR 0007](adrs/0007-today-is-not-bookable.md)).
  Clients cannot change or cancel a same-day visit in the app; they message Yoyo.
- **Per-client rules** (max upcoming, paused, window) are checked in an
  interactive transaction that first takes `SELECT ... FOR NO KEY UPDATE` on
  the client's `User` row, so a double-tap cannot create two upcoming bookings
  (NO KEY: it doesn't block the key-share lock a `Booking` or `Notice` insert
  for that user takes). This lives in `src/lib/bookingService.ts`; pushes and
  in-app records go out only after the commit. Upcoming means `BOOKED` from today on.
  Each client change bumps `Booking.changeCount`, which names its notices
  (`booking-change:<id>:<n>`, [ADR 0077](adrs/0077-client-booking-writes-keys-and-upcoming.md));
  a change whose `n` is no longer the booking's latest after the commit, or
  whose visit is no longer `BOOKED` (cancelled meanwhile), sends nothing, so
  notices never arrive out of order and "moved" never follows "cancelled"
  ([ADR 0083](adrs/0083-owner-booking-actions-and-closing-days.md)).
- **One client per day, `dayHold`:** every `COMPLETED` visit holds its day
  except an undone no-show (below), which stays released
  ([ADR 0083](adrs/0083-owner-booking-actions-and-closing-days.md) supersedes
  [ADR 0045](adrs/0045-one-client-per-day-unique-dayhold.md) in that part).
- **A paused client can cancel but not move a visit**, on purpose: cancelling
  only gives a day back; moving books a day, which the pause refuses
  ([ADR 0083](adrs/0083-owner-booking-actions-and-closing-days.md)).
- **The service must end by `dayEndMinute`:** `startMinute + durationMinutes ≤
  dayEndMinute`, `startMinute ≥ dayStartMinute`,
  `(startMinute − dayStartMinute) % slotStepMinutes == 0`. Pure function,
  `availability.ts`, tested at the edges (a 90-minute service at 12:30 is the
  last slot in a 9–14 day).
- **Snapshots:** `serviceName`, `durationMinutes`, `priceCents` are copied onto
  the booking. A menu edit never rewrites history or the Venmo amount.
- Closing a day refuses (`409 day_has_booking`) while a `BOOKED` visit holds
  it; Yoyo cancels it first (which notifies the client). No silent
  cancellations. A booking write and a close of the same day both take a
  per-day advisory lock (`lockDay`) before checking, so they can't both pass
  ([ADR 0083](adrs/0083-owner-booking-actions-and-closing-days.md)).
- Yoyo's booking actions follow one table (`ownerTransition` in `booking.ts`):
  only a `BOOKED` visit gets an outcome; done or no-show only once its start
  time has passed (studio time); paid only once its day has come (payment is
  in person, no prepayment in v1); asking for the outcome a visit already has
  is a no-op, so a double tap never counts two no-shows.
- No-show: owner marks `NO_SHOW` → `noShowCount++`; at `noShowLimit`,
  `bookingPaused = true`. Clearing the pause is a separate owner action
  (`clear-pause`) that resets **both** (`noShowCount = 0`,
  `bookingPaused = false`): a fresh start ([ADR 0006](adrs/0006-no-show-pause.md)).
  A no-show marked by mistake is undone by marking the visit complete: the
  count drops by one (not below 0), the pause lifts once below the limit, and
  the visit is `COMPLETED` without re-holding its day (the one `COMPLETED`
  visit with `dayHold = null`, [ADR 0083](adrs/0083-owner-booking-actions-and-closing-days.md)).
  Clear-pause records `User.pauseClearedAt` and a no-show records
  `Booking.noShowAt`; undoing a miss marked before the last clear leaves the
  count alone, since the clear already forgave it
  ([ADR 0088](adrs/0088-clear-pause-timestamp-and-owner-clients-scope.md)).

### 5.3 Invites

*Per ADR 0110.*

- Code: 128 random bits, base64url (22 chars), in `https://<domain>/i/<code>`.
  Stored as `sha256(code)` in `codeHash`. 128 bits makes an unsalted fast hash
  fine; there is nothing to brute-force.
- **A single-use link, first redeemer wins.** The invite is bound to nothing
  but its code: whoever redeems it first, before it expires
  (`inviteTtlDays` in `Settings`, default 7) and while it isn't revoked, is admitted. A forwarded or leaked
  link admits its first user; the owner accepts that risk and is told who
  joined via whom (below). `toPhone` stays a required column and is written
  `""` (schema additive only; the precedent is ADR 0105).
- **Delivery:** none from the server. `POST /invites` returns the link once,
  and the app opens the iOS share sheet; the inviter sends it however they
  like. No text, no email.
- `inviteeName` is only the inviter's label ("Who's this for?"), shown in their
  list and to Yoyo; it never becomes the member's name. It must pass
  `src/lib/personName.ts`.
- Redemption is one interactive transaction ([ADR 0090](adrs/0090-invite-redeem-transaction-and-who-gets-the-text.md)):
  lock the inviter `FOR SHARE` while `ACTIVE`; claim the invite with the
  conditional update `updateMany({ where: { id, usedAt: null, revokedAt: null,
  expiresAt: { gt: now } }, data: { usedAt, usedById } })` (count 0 = already
  used/revoked/expired); admit the user `WHERE status = 'PENDING'` (the name
  is never written here); then delete the person's
  `JoinRequest` (any status; its confirmations cascade), since the invite is a
  separate door and a declined requester may still be invited. Any step that
  finds nothing rolls the whole transaction back. `usedById @unique` forbids
  reuse. Two people redeeming one link at once: one claim wins, the other gets
  `invite_not_valid`.
- After the commit Yoyo gets an owner push, `owner_new_member` ("New member:
  Lee, via Kara", §9), so a forwarded link is noticed.
- An invite works only while its inviter is `ACTIVE`; a removed inviter's
  invites preview as `{valid:false}` and redeem as `invite_not_valid`.
- **The App Review demo invite** is the one reusable code (§10.6). It is an
  ordinary `Invite` row from Yoyo with the additive `demo = true`, labelled
  "App Review". Redeem never claims it (`usedAt` and `usedById` stay null), so
  every reviewer can use it while it is unrevoked and unexpired, and the
  inviter lock still applies. Its redeemer is admitted with `isDemo = true` at
  depth 2 (`MAX_DEPTH`, so the account can never invite), `joinedVia INVITE`,
  `invitedById` Yoyo, all in the redeem transaction; `owner_new_member` is
  not sent (notify's `isDemo` skip is the backstop). Preview, redeem and their
  errors answer exactly as for any invite (ADR 0037); preview never reads the
  flag. Only `pnpm demo:invite` (`scripts/demo-invite.ts`,
  `src/lib/demoInvite.ts`) creates one: in one transaction it revokes every
  live demo invite and creates a fresh random code (30 days; `--days N`, up to
  90), touching no other invite and no user. A fresh code each run, rather
  than one well-known code, means a code from old review notes dies at the
  next run, and it fits hashed codes (ADR 0047): a code can be replaced, never
  printed again. `--revoke` only closes the door; demo accounts already
  admitted stay. `--revoke --end-sessions` also deletes the sessions and
  device tokens of every `isDemo` user, and of no one else, for a code that
  leaked (Yoyo can't remove a demo account: it is out of her views and
  removal refuses it). The accounts stay `ACTIVE`, so the same Apple ID can
  sign in again; it signs out everyone who is in now. `--revoke
  --remove-demo-accounts` ([ADR 0115](adrs/0115-reports-email-only-demo-reports-emailed-demo-accounts-removable-by-script.md)) shuts them out for good,
  in one transaction under every demo account's row lock: each live `isDemo`
  user has its upcoming visits cancelled by `SYSTEM`, becomes `REMOVED`, and
  has its Apple `sub` and verified emails blocked (`blockEntriesFor`, HMACs,
  with no `name`, so a reviewer's name never flags Yoyo's request cards);
  every demo account's sessions and device tokens go. `isDemo` is in every
  filter, so no real member and never the owner is touched; Yoyo's removal
  still refuses demo accounts. A removed demo account signs in to the removed
  stage like anyone removed, and once deleted the block refuses its Apple ID.
  A later `demo:invite` lifts no block, so it is for a leak, not routine
  clean-up: the next reviewer must use an Apple ID that was not removed.
  Against a remote database it needs `IDENTITY_HMAC_KEY` inline (read before
  `.env.local` loads), or the blocks would be hashed under the local key. The script refuses a local `DATABASE_URL` unless
  `--allow-local` (the slip it catches is a forgotten inline production URL,
  which leaves `.env.local`'s local one in place), and a run against a remote
  database never uses the dev clock.

### 5.4 Join requests

- **No enumeration.** `POST /join-request` always answers `202` with stage
  `request_pending`, whether the phrase was right, the names matched, or the
  identity is blocked. A wrong phrase or a block creates the request as
  `FILTERED`: it never notifies a member or reaches Yoyo's queue, and at the
  deadline it becomes `DECLINED` — the same neutral outcome, on the same clock,
  as a real decline. One request per identity at a time, and at most three per
  identity ever: a pending request may be withdrawn and resent, but
  `User.joinRequestCount` caps it, so guessing costs an Apple ID per three
  attempts (per ADR 0110 and [ADR 0119](adrs/0119-early-request-decisions-withdraw-and-request-cap.md); it used to cost a verified phone
  number per attempt). The limits stay as they are (§8.1).
- **Withdrawing** (`withdrawJoinRequest`, [ADR 0119](adrs/0119-early-request-decisions-withdraw-and-request-cap.md)): one transaction under
  the user row's `FOR NO KEY UPDATE` lock (`lockLiveUserForWrite`, which the
  submit takes too, so a resend, a double tap and an account deletion
  serialise). It reads the stage and the count, refuses at the cap
  (`request_limit`) or outside `request_pending` (`not_pending`), and deletes
  the request `WHERE status IN ('CONFIRMING', 'WITH_OWNER', 'FILTERED')`. The
  confirmations cascade, so a member's ask leaves her list and its push opens
  `404`; Yoyo's card, if any, leaves her lists and its push opens `404`. Every
  pending status takes the same queries and gets the same answer. A decision
  that commits first wins: the delete then finds nothing and the answer gives
  the new stage. A row from before the count existed reads 0 with one request,
  and the withdraw writes 1.
- The phrase is compared trimmed and case-folded with `timingSafeEqual`. It is
  stored plainly in `Settings` because Yoyo reads and edits it; it appears in no
  client response.
- **Matching names to members is deterministic code only** (`matchMember` in
  `src/lib/membership.ts`; [ADR 0048](adrs/0048-name-matching-code-first.md)):
  normalise (lower-case, punctuation to spaces), then score each `ACTIVE` member by
  the max of the Levenshtein ratio and an order-insensitive token ratio
  ("Smith, Sarah" = "Sarah Smith"). The best score ≥ **0.75** wins. A **tie for
  best is no match**: asking the wrong member would show them the requester's
  name. No model is involved in matching. `src/lib/nameMatch.ts` adds three
  rules on top ([ADR 0087](adrs/0087-join-request-name-rules-and-deferred-asks.md)):
  a nickname table (`src/lib/nicknames.ts`: "Katie" = Katherine), first name +
  last initial ("Kara L.", 0.9) and a first name alone (exactly 0.75, so two
  members with that first name tie). Candidates are `ACTIVE` clients only:
  never the owner or the App Review account.
- **Same work on every path.** `submitJoinRequest` (`src/lib/joinRequests.ts`)
  makes the same queries in the same order whatever the outcome; a `FILTERED`
  request (wrong phrase, blocked identity, or over `join-request:ip`) stores its
  confirmations with `memberId = null`, so no member query can surface it.
  Member asks (`notify` key `vouch-ask:<confirmationId>`) are sent with
  `after()`, once the `202` has gone, so a send's latency says nothing.
- **Answering** (`answerConfirmation`, [ADR 0094](adrs/0094-vouch-answers-once-while-confirming.md)):
  one conditional update (`answer IS NULL`, request `CONFIRMING`, before
  `deadlineAt`), so an answer is final and a late one is refused `closed`.
  When every matched confirmation (`memberId` not null) has an answer,
  `maybeHandToOwner` moves the request `CONFIRMING → WITH_OWNER` with a
  conditional update and then builds the card (`requestCard.buildRequestCard`);
  a request with no matched member waits for its deadline. The hourly tick is
  the backstop ([ADR 0098](adrs/0098-cron-tick-jobs-and-request-deadlines.md)):
  it hands over a fully answered request whose `after()` was lost, moves every
  `CONFIRMING` request at its deadline, and re-sends any member ask still owed.
- `JoinConfirmation @@unique([requestId, memberId])`: two names resolving to one
  member ask once. Unmatched names are rows with `memberId = null`; the card says
  'No client matched "Jen S."'.
- **The card is facts first.** `facts` (JSON) is computed in code: each named
  person and their answer/note or silence, block-list hits, similar names among
  blocked or removed people. `FILTERED` requests (wrong phrase, blocked
  identity) never reach Yoyo at all: no card, no count. `summary` is a fixed
  template over those facts (`templateSummary`, ux-design §6.4, §7); Yoyo's
  decision UI shows the facts themselves too.
- **Building the card** (`src/lib/requestCard.ts`, [ADR 0095](adrs/0095-request-card-built-in-two-idempotent-steps.md))
  reads the request after the hand-over update and takes two repeatable steps:
  store `facts` + `summary` (conditional on `summary IS NULL`, so a racing
  builder stores and sends nothing), then push Yoyo "New request" (`notify` key
  `request-card:<id>`, route `/owner/requests/<id>`) and set `ownerNotifiedAt`
  unless that notice failed. `facts` holds each named person (`yes` / `no` /
  `no_answer` / `no_member`, with the member's note), `confirmedCount`,
  `namedCount`, `confirmedBy` (the earliest YES, [ADR 0070](adrs/0070-approved-requester-invited-by-first-confirmer.md)),
  `requestWarnings`, and `similarNames` (removed or blocked names within 2
  edits). `buildMissingCards(now)` finishes any `WITH_OWNER` request with
  `ownerNotifiedAt` null (a build that threw, a failed push, or a hand-over
  before S7.3); the hourly cron calls it.
- **Yoyo decides** (`decideRequest`, [ADR 0097](adrs/0097-owner-request-decisions.md)),
  from `WITH_OWNER`, or early from `CONFIRMING` ([ADR 0119](adrs/0119-early-request-decisions-withdraw-and-request-cap.md): she need not
  wait out the deadline for a request nobody can vouch for; never from
  `FILTERED`). An early decision ends the confirming stage by the existing
  rules: asks count only while `CONFIRMING`, the hand-over and the cron move
  only `CONFIRMING`, and a card is built only for `WITH_OWNER`. Its facts stay
  live and its summary null. It tells the requester before 48 hours that the
  phrase was right (a filtered request always runs the full window), which the
  owner accepted. Approve is one transaction: admit the requester
  `WHERE status = 'PENDING'` (depth 2, `joinedVia REQUEST`, `invitedById` =
  the earliest YES from the confirmation rows, [ADR 0070](adrs/0070-approved-requester-invited-by-first-confirmer.md)),
  then `CONFIRMING`/`WITH_OWNER → APPROVED`; either finding no row rolls both back. The user
  row goes first, as in an invite redeem, so the two serialise instead of
  deadlocking, and a requester an invite already admitted is never moved.
  Decline is one conditional update. **`decidedAt` is set only by her
  decision**: the cron's `FILTERED → DECLINED` leaves it null, which is how the
  Decided list and the detail keep filtered requests out.

### 5.5 Removal and the block list

*Per ADR 0110.*

Removal (owner, `src/lib/removal.ts`) in one transaction under the client's
row lock: `status = REMOVED`, `removedAt`, cancel every `BOOKED` visit not yet
started (`cancelledBy SYSTEM`, through `bookingService.cancelForRemoval`),
delete sessions and device tokens, write `BlockedIdentity` rows for the
profile email, every account email, and every `apple:` `sub`. Nothing is sent
to the removed person: their devices are gone, and the neutral `removed` stage
screen is their record. The inviter and the member's invitees are untouched. Only an `ACTIVE` client can
be removed; the owner gets `400 cannot_remove_owner`, and removing someone
already removed changes nothing ([ADR 0088](adrs/0088-clear-pause-timestamp-and-owner-clients-scope.md)).

`BlockedIdentity` stores `HMAC-SHA256(IDENTITY_HMAC_KEY, normalised value)`,
not the value: we can recognise a returning identity without keeping one. Name
is kept in plaintext, owner-only, for similar-name flags. It has no foreign key
to `User`, so it survives deletion by construction. **`IDENTITY_HMAC_KEY` must
never be rotated** — doing so silently unblocks everyone. It is deliberately not
derived from `AUTH_SECRET`, which may need rotating.

Code split: `src/lib/blocklist.ts` owns normalising (email lower-cased) and
hashing (`identityHmac(kind, value)`), and turns a person's identities into
candidates `{kind, valueHmac}` with `kind` one of `email | apple` (the
`BlockedIdentity.kind` string). Rows of kind `phone` or `google` written
before ADR 0110 stay in the table but are inert: nothing writes or checks
those kinds. The pure `membership.isBlocked(candidates, blocked)` only
compares `{kind, valueHmac}` pairs; it never sees a plaintext value.

Checks: at sign-in (Apple `sub`, verified email) and at join request. A
hit gives the same neutral screen as any refusal, in the UX wording: "Thanks for
your interest in Yoyo's. She isn't able to take new clients right now." + Sign
out ([ADR 0069](adrs/0069-identical-neutral-responses.md),
[ux-design §5](ux-design.md#5-states)). Declined, removed and blocked people see
exactly the same copy.

At sign-in (`src/lib/signIn.ts`), a removed member whose account still exists
signs into their own removed user. A blocked `sub` or email with no account (or
on an account that is not removed) creates nothing: the route answers the same
`200 {token, expires, me}` with `stage "removed"`, but the token is never stored
and authenticates nothing ([ADR 0078](adrs/0078-blocked-sign-in-gets-unbacked-removed-answer.md)).
Only a provider-verified email is stored or checked; an unverified one is
treated as absent.

Declining a request does **not** block anyone; only removal writes
`BlockedIdentity` rows.

Accepted risk (ADR 0110): a removed person can come back with a new Apple ID
and a fresh email. Only Yoyo's similar-name flags and her "new member, via
whom" alert stand in the way. No DeviceCheck or App Attest.

### 5.6 Other tables

**Message records (per ADR 0110).** `Message` gains two additive columns: `system Boolean @default(false)` and
`noticeKey String? @unique`. A system line is the in-app record of a notice
(§9): written by `notify()` in the client's thread with the notice's `Notice`
key as `noticeKey`, so a retried notice can never write a second line. System
lines are never counted unread on either side, carry no address, and are
shown to both the client and Yoyo.

`ContentReport` (a reported message, ids and a fixed reason only, §8.6,
[ADR 0113](adrs/0113-reporting-is-messages-only-yoyo-moderates-removal-blocks.md)).

`Notice` (send ledger, §6.2), `Briefing` (cached evening briefing),
`RateLimit` (§8.1), `AiUsage` (unused since [ADR 0111](adrs/0111-deterministic-only-no-ai.md); kept because schema changes are additive). `Settings` is one row, `id = 1`, created by
the seed/first read.

Left in place, unused, because schema changes are additive only (per ADR
0110): `User.phone`, `phoneVerifiedAt` and `smsOptedOutAt`; `Invite.toPhone`
(written `""`). `Notice.channel` and `BlockedIdentity.kind` are strings, so
dropping `sms`, `phone` and `google` is a code change only.

---

## 6. Time, cron and sends

### 6.1 Studio time

- **Every calendar fact is studio-local**: `date` is a `"YYYY-MM-DD"` string,
  times are minutes after local midnight, `Settings.timezone` is an IANA zone.
  A day cannot shift because a server, a phone or a browser is elsewhere, and
  DST cannot create or eat a slot. Roughly lesson (its "every user's day is
  their own" bugs) inverted: here there is exactly one day, the studio's.
- `src/lib/studioTime.ts` is the only place that converts between instants and
  studio dates/minutes (`Intl.DateTimeFormat` with `timeZone`; no date
  library). `todayInStudio(now, tz)`, `studioInstant(date, minute, tz)`,
  `studioDateAndMinute(instant, tz)`, `formatStudioDate(date)` (`"Thu 4 Dec"`),
  and `addDays(date, n)` / `formatTime(minute)` re-exported from `booking.ts`.
  The zone is an argument (callers pass `getSettings().timezone`), so the rules
  stay pure. Tested across both DST transitions and under several host zones.
- Clients display what the server sends (`date`, `startMinute`) and do no zone
  math. The iOS app formats a studio date with a `Calendar` pinned to the
  studio zone from `/studio`, never `.current`.

### 6.2 One hourly cron, idempotent jobs

`vercel.json` declares one cron, `0 * * * *` → `/api/cron/tick`, bearer
`CRON_SECRET` (Roughly; compared with `timingSafeEqual`, and an unset secret
refuses everyone). The tick takes "now" from `clock.now()`, computes the studio
date and minute, and runs every job in the registry in `src/lib/jobs.ts`
(`{name, dueAt(studioNow, settings), run(now)}`) that is **due and not yet
done**. It answers `{studioDate, studioMinute, jobs: {<name>: {sent, skipped,
failed}}}`; a job that throws counts one `failed` and never stops the next
([ADR 0098](adrs/0098-cron-tick-jobs-and-request-deadlines.md)):

| Job | Due when (studio-local) | Notice key |
|---|---|---|
| `reminders`: day-before reminder to each `ACTIVE`, non-demo client with a `BOOKED` booking tomorrow: a push, "The address is in the app.", and its in-app record; never the address (per ADR 0110). Due at `REMINDER_HOUR`, the hour the address window opens (§3) | hour ≥ 17 | `reminder:<bookingId>:<date>` ([ADR 0071](adrs/0071-reminder-key-includes-visit-date.md): a visit moved after its reminder is reminded again for the new date; [ADR 0100](adrs/0100-reminder-and-unpaid-nudge-jobs.md)) |
| `eveningBriefing`: build tomorrow's `Briefing` (template summary, notes appended) and push Yoyo the first visit and note count (ux-design §6.2), even when no one is booked; no text fallback (per ADR 0110) | hour ≥ 19 | `briefing:<tomorrow>` ([ADR 0102](adrs/0102-evening-briefing-facts-notes-and-rebuild.md)) |
| `unpaidNudge`: end-of-day nudge to the owner about today's unpaid visits (`COMPLETED` & unpaid, or still `BOOKED` past its end), naming the first and the count; push only (per ADR 0110) | hour ≥ 18 | `unpaid:<today>` ([ADR 0100](adrs/0100-reminder-and-unpaid-nudge-jobs.md)) |
| `requestDeadlines`: `CONFIRMING` past `deadlineAt` → `WITH_OWNER` (whether or not anyone matched or answered); `CONFIRMING` with every matched member answered → `WITH_OWNER` early (a lost `after()` hand-over); `FILTERED` past → `DECLINED` (`decidedAt` left null, [ADR 0097](adrs/0097-owner-request-decisions.md)) + neutral push to a requester still `PENDING`, re-sent while owed for 7 days; then `buildMissingCards` builds and pushes every card still owed ([ADR 0095](adrs/0095-request-card-built-in-two-idempotent-steps.md)) | any tick | `request-card:<id>`, `request-declined:<id>` |
| `vouchAsks`: re-send each member ask still owed on a live request (the submit's `after()` was lost, or the send failed), to `ACTIVE` members only | any tick | `vouch-ask:<confirmationId>` |
| `rateLimitCleanup`: delete `RateLimit` windows that started over 24 h ago (the longest window; `hit()` refuses a longer one) | any tick | — |
| `noticeRetry` (last): resend, from its stored payload, each failed **inline** Notice on the allowlist with attempts left once 5 minutes have passed since its last attempt, and take back each Notice stuck `claimed` for over 10 minutes (a job-owned one is only marked failed, for its job). It never resends one older than 3 hours or no longer true (`noticeTruth.ts`; those are given up quietly), takes up to 20 a tick and stops taking more after 30 s ([ADR 0117](adrs/0117-notice-stores-its-payload-and-the-tick-retries-failed-and-stuck-sends.md), §9) | any tick | the row's own key |

Every move is a conditional update and every send a `Notice` key, so a second
or overlapping tick moves and sends nothing twice; what another run already
did is counted `skipped` ([ADR 0098](adrs/0098-cron-tick-jobs-and-request-deadlines.md)).
The evening jobs register with `fromHour`: `reminders` (17) and `unpaidNudge` (18) in S11.3, `eveningBriefing` (19) in S11.4.

"Hour ≥ X and not yet done" (rather than "hour == X") means a missed or late
tick catches up, and DST changes the UTC hour it fires at without changing the
local one. Booking or moving a visit onto tomorrow *after* 17:00 sends its
reminder from the booking service right after the confirmation or "changed"
push, under the same key (and the address window is already open, §3), so the tick then reports it `skipped`: the evening's
last tick may already have run, and from 17:00 the next day the job asks about
the day after ([ADR 0100](adrs/0100-reminder-and-unpaid-nudge-jobs.md)).

**Idempotency:** a send first inserts `Notice{key, status: "claimed"}`. A unique
violation means another run owns it: skip. After sending: `sent`, or `failed`
with `lastError`. Scheduled jobs retry a `failed` notice (up to 3 attempts) by
re-running their due job, which calls `notify` again with the same key; that
takes back only a `failed` row with attempts left. After a partial delivery
the row's `channel` is narrowed to what did not get through (per ADR 0110 a
notice owes its push and its in-app record, §9), so a retry sends only that ([ADR 0075](adrs/0075-notify-channels-retries-and-partial-delivery.md)).
An inline send's claim also stores what it sends (`Notice.payload`), so
`noticeRetry` resends it while it is still true, and takes back a row left
`claimed` by a run that died; the keys above stay their jobs' alone. The
attempt that spends a row's last try logs it once ([ADR 0117](adrs/0117-notice-stores-its-payload-and-the-tick-retries-failed-and-stuck-sends.md), §9).
Two overlapping ticks therefore cannot double-notify anyone, and a crashed run
is picked up instead of leaving silence. Immediate sends (booking confirmation,
"X says she knows you", the new-member alert) go out inline in the request with a key too.

**Vercel plan:** hourly crons need Vercel **Pro** (Hobby allows a cron only once
a day). Pro is also what Vercel's terms require for commercial use, and **we
are on Pro: the hourly tick is the plan**. Only if forced onto Hobby
temporarily, schedule the same route daily at `0 1 * * *` (01:00 UTC ≈
20:00 EST / 21:00 EDT in New York, after every due hour above); "due and not
yet done" then catches up missed reminders while the booking is still in the
future, only later. At 01:00 UTC it is still the previous studio date in both
offsets, and every evening job is due (tested in `src/lib/jobs.test.ts`); a
"~21:00 UTC" schedule would be 16:00 EST and miss them. Hobby **rejects** an
hourly cron at deploy time, so the fallback is never automatic: switching
`vercel.json` to `0 1 * * *` is a manual change.

### 6.3 Twilio

*Per ADR 0110.*

There is no Twilio, no text message and no verification code. Every notice is
an APNs push plus an in-app record (§9). Removed with it: the Verify and
Messaging providers (`twilioVerify.ts`, `twilioSms.ts`) and their fakes, the
`TWILIO_*` and `SMS_PROVIDER` variables and their check in
`scripts/vercel-build.mjs`, STOP and opt-out handling (`smsOptedOutAt` stays
in the schema, unused), every text fallback, and the A2P 10DLC registration.
Closing or changing the Twilio account is the owner's call (AGENTS.md, "Ask
first").

---

<a id="7-ai-claude"></a>
## 7. Deterministic only: templates, no AI

*Per [ADR 0111](adrs/0111-deterministic-only-no-ai.md).* The app is purely
deterministic: the same inputs always give the same outputs and wording.
There is no model and no probabilistic logic. Nothing is sent to an AI
provider, and there is no model SDK, API key, spend ceiling or usage metering.

- **Randomness is for security only**: invite codes (`codes.ts`), session
  tokens (`apiAuth.ts`, `nativeSignIn.ts`) and database ids. It never changes
  what a user sees beyond the code or id itself.
- **"Now" comes only from `clock.ts`** ([ADR 0044](adrs/0044-clock-is-only-source-of-now.md)).
  The one other wall-clock read is `push.ts` stamping the APNs provider JWT,
  which Apple checks against real time and nobody sees.
- **Matching is rule-based**: edit-distance name matching (§5.4) and the
  similar-name check give the same result for the same names. Lists a user
  sees must be sorted in code or by `orderBy` down to a unique key, never
  left to the database's row order; the card's similar names are sorted
  before they are listed. Known gaps: the owner client list and invite tree
  sort by name with no tie-break, and the owner inbox by last message time
  with no tie-break, so two equal keys can swap.

- **Two texts, both templates.** The request card's `summary` is
  `templateSummary(facts)` (`src/lib/requestCard.ts`) and the evening
  briefing's summary is `briefingSummary(facts)`, its `factLines` joined
  (`src/lib/briefing.ts`). Each is fixed sentences over facts computed in
  code (§5.4 for the card; below for the briefing). The wording is in
  ux-design §6.4. The same facts always give the same words, and tests pin
  the exact text.
- **The card** names who confirmed and who said no (each with her note, on
  one line, otherwise as written), who didn't answer by the deadline, names
  that matched no client, and names similar to someone removed or blocked.
  The card is handed to Yoyo only once everyone answered or the deadline
  passed, so silence always means the deadline ran out.
- **The briefing** is assembled in code
  ([ADR 0102](adrs/0102-evening-briefing-facts-notes-and-rebuild.md)):
  `briefingFacts` computes the day's facts (each visit's client first name
  through `personName`, start, service and length; closed or not; requests
  waiting for Yoyo; unpaid visits), selecting no phone, email, address or
  note column; `composeBriefing` appends her notes **verbatim** after the
  summary ("Your notes on Kara:"). The `Briefing` row stores the fact lines,
  the summary (in `narration`) and `source = "template"`; from today on it is
  rebuilt when read and written only when the words or notes changed; a past
  date is frozen; the notes are appended as they are now.
- **Rows from before ADR 0111.** A card may carry `facts.summarySource = "ai"`
  and the model's words in `summary`: the owner API renders `summary` from the
  stored facts instead, and `summaryIsAi` is always `false`. A past `Briefing`
  row with `source = "ai"` shows its stored fact lines, not the model's words;
  a current one is rebuilt. `AiUsage` stays in the schema, unused (schema
  changes are additive only, [ADR 0017](adrs/0017-db-push-guarded-to-production-additive-only.md)).
- **API names kept.** `summaryIsAi`, the briefing's `source` and `narration`
  stay for older builds; the app no longer reads `summaryIsAi` and titles the
  card's summary plain "Summary". `GET owner/ai-usage` is gone (nothing
  called it).
- **Why:** the app doesn't need a model; App Review rejected Roughly under
  guidelines 5.1.1(i) and 5.1.2(i) for sending user data to a third-party AI
  without in-app consent, and the card sent requester and member names, vouch
  notes and similar-name warnings; and it removes a paid service and its rules.

---

## 8. Security and abuse

### 8.1 Rate limits (Postgres fixed windows, `src/lib/rateLimit.ts`)

Per ADR 0110 the `phone-start:*` and `phone-check:*` limits go with the phone
step; the rest are unchanged (Q4).

| Key | Limit | Response when hit |
|---|---|---|
| `join-request:ip:<ip>` | 20 / day ([ADR 0087](adrs/0087-join-request-name-rules-and-deferred-asks.md)) | still `202` — counted, filtered, never revealed |
| `invite-preview:ip:<ip>` | 30 / hour (`INVITE_PREVIEW_LIMIT`, one constant for the API and the page) | 429 (the `/i/[code]` page counts in the same bucket and shows its one neutral message instead, ADR 0091) |
| `signin:ip:<ip>` | 30 / hour (300 only while `devToolsEnabled()`, so a full local UI suite from one IP fits; never in any build, #179) | 429 |
| `invites:create:user:<id>` | 10 / day | 429 |
| `reports:user:<id>` | 20 / day (`REPORT_LIMIT`) | 429, before the message is looked up |

Per account, not a window: `User.joinRequestCount` caps join requests at
three ever ([ADR 0119](adrs/0119-early-request-decisions-withdraw-and-request-cap.md)). A withdraw at the cap is `409 request_limit` (about
the caller's own row only); a submit past it is still `202`, stored `FILTERED`.

IP from `x-forwarded-for`'s first hop (Vercel sets it). Nothing the server
sends costs per message any more, so invite creation and join requests are the
limits to test.

### 8.2 No enumeration, anywhere

*Per ADR 0110.*

`invites/preview` says only valid/invalid. `join-request` always says pending
(§5.4), and withdrawing it answers the same for a filtered request as for a
real one ([ADR 0119](adrs/0119-early-request-decisions-withdraw-and-request-cap.md)). The address route answers the same `404 not_found` in every refused
case (§3). The report route answers the same `404 not_found` for a missing
message, one in another thread, your own and a system line (§8.6). Owner-only 404s and "not yours" 404s are indistinguishable (§3).

### 8.3 App Attest: not in v1

*Per ADR 0110.*

Roughly has App Attest because its costly path (model calls) is reachable by
anyone with an Apple ID. Here there is no model call at all ([ADR 0111](adrs/0111-deterministic-only-no-ai.md)). The gates
that matter are single-use, expiring invite links with Yoyo told who joined
via whom, the phrase plus two human confirmations plus Yoyo's approval, the
block list on Apple `sub` and email, and per-route limits. Attest would add a
three-stage rollout (server-optional, client-ships, enforce) for no extra
protection, and DeviceCheck would stop a removed person only on the same
iPhone; the owner accepts that someone could return with a new Apple ID.
Revisit if an iOS-only costly endpoint ever appears.

### 8.4 Secrets

| Secret | Notes |
|---|---|
| `DATABASE_URL` | Per environment scope (§1). |
| `AUTH_SECRET` | Rotatable. Reserved for signing web OAuth state cookies; no code uses it while there is no web sign-in (per ADR 0110). |
| `IDENTITY_HMAC_KEY` | Block list. **Never rotate.** |
| `CRON_SECRET` | Vercel sends it as the cron bearer. |
| `APNS_PRIVATE_KEY`, `APNS_KEY_ID`, `APNS_TEAM_ID` | `.p8` contents in the env var, `\n`-escaped (Roughly). `APNS_TEAM_ID` also names the app in the AASA file (§10.4). |
| `RESEND_API_KEY` | Resend API key for the developer's report email ([ADR 0114](adrs/0114-client-reports-emailed-to-the-developer.md), `src/lib/providers/resend.ts`). With `EMAIL_FROM` (not a secret: an address on a domain verified in Resend), required by the production build (§8.5). |
| `AUTH_APPLE_PRIVATE_KEY`, `AUTH_APPLE_KEY_ID` | Sign in with Apple key (`.p8`, `\n`-escaped; team = `APNS_TEAM_ID`; client = `AUTH_APPLE_BUNDLE_ID`). Used only to mint the client-secret JWT that revokes a user's Apple tokens on account deletion (§10.5, `src/lib/providers/appleRevoke.ts`). Missing in production: each deletion still succeeds and records the revoke as `failed` / `not_configured`. |

Mark these Sensitive in Vercel. Do **not** mark non-secrets Sensitive
(`APP_URL`, `OWNER_EMAIL`, `OWNER_APPLE_SUB`, bundle IDs,
`APNS_BUNDLE_ID`, `EMAIL_FROM`). There are no `TWILIO_*` or `AUTH_GOOGLE_*` variables (per
ADR 0110), and no `ANTHROPIC_API_KEY`, `LLM_MODEL` or `AI_MONTHLY_CEILING_USD`
(per ADR 0111).
Nothing secret is ever in the iOS binary: the app holds only its session token.

### 8.5 Schema changes and deploys

`scripts/vercel-build.mjs` runs `prisma db push --accept-data-loss` **only when
`VERCEL_ENV === 'production'`** and before `next build`, so code and schema move
together (Roughly's 2026-08-26 incident). Keep that guard; it is what stops a
PR preview from reshaping production. Schema changes must be additive; a drop
or rename needs a written plan and the owner's OK.

In the same production branch, and **before** the schema push, the build
refuses (exits non-zero, so the deployment is never promoted and the schema
is untouched) when either of these is missing:

- any of `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_PRIVATE_KEY`, `APNS_BUNDLE_ID`,
  the variables `src/lib/push.ts` reads (`APNS_ENV_VARS`; `push.test.ts`
  fails if the script's copy drifts): every notice is a push (§9,
  [ADR 0112](adrs/0112-apns-host-per-token-payload-contract-and-build-check.md));
- either of `RESEND_API_KEY`, `EMAIL_FROM`, the variables
  `src/lib/providers/resend.ts` reads (`RESEND_ENV_VARS`; `resend.test.ts`
  fails if the script's copy drifts): a client's report reaches the developer
  by email, the one look at a report about Yoyo's words by someone other than
  Yoyo, which is what App Review checks for guideline 1.2 (§8.6,
  [ADR 0114](adrs/0114-client-reports-emailed-to-the-developer.md));
- **both** `OWNER_EMAIL` and `OWNER_APPLE_SUB`: with both blank, the owner
  bootstrap (§2.4) matches nobody and the studio has no owner.

It checks no `TWILIO_*` variable; there is no Twilio (per ADR 0110, §6.3).
Preview and local builds are not checked. `scripts/vercel-build.test.ts` runs
the script with stubbed `prisma` and `next`.

**Launch runbook** (first production deploy):

1. In Vercel, **Production** scope only, set the four `APNS_*` variables and
   `OWNER_EMAIL` (Yoyo's Apple ID email) or, if she uses Hide My Email,
   `OWNER_APPLE_SUB`. Without them the release build fails before the schema
   push, which is the intended stop.
2. Yoyo signs in with Apple. The owner bootstrap runs **only at sign-in**: if
   she signed in before either owner variable was set, she is an ordinary
   newcomer until she signs out and signs back in, which promotes her.
3. Leftover `TWILIO_*` and `SMS_PROVIDER` values in Vercel are not read and
   can be deleted; closing the Twilio account is the owner's call (§6.3).
4. The support email is set: `SUPPORT_EMAIL` in `src/lib/contact.ts` is
   `myhumblecoder@gmail.com` (owner decision, 2026-12-05), and `/support`
   links it. App Store Connect's support contact must use the same address.
   `contact.test.ts` pins it, so changing it is a deliberate change made in
   both places. The pages name the developer, Thomas Gooch
   (`DEVELOPER`), who must match the App Store seller name.
5. **Report email** ([ADR 0114](adrs/0114-client-reports-emailed-to-the-developer.md)).
   The owner creates a Resend account (resend.com), then either verifies a
   sending domain in Resend (Domains › Add domain, then the DNS records it
   lists at the domain's DNS host, until it shows Verified) and uses an
   address on it, e.g. `Yo Candy Nails <reports@<that domain>>`, or, until a domain
   is verified, uses Resend's test sender `Yo Candy Nails <onboarding@resend.dev>`,
   which delivers only to the address the Resend account was created with,
   so that account must be `SUPPORT_EMAIL`'s address. Create an API key with
   "Sending access", then in Vercel, **Production** scope, set
   `RESEND_API_KEY` (Sensitive) and `EMAIL_FROM`. Leave `EMAIL_PROVIDER`
   unset (production defaults to Resend; `fake` there refuses to start).
   Without both variables the release build fails before the schema push. To
   check after a deploy: a client's report shows `report-email:<reportId>`
   as `sent` in `Notice`; `failed` with `lastError` `email: not_configured`,
   `validation_error` or `http_<status>` says what to fix. Emails go to
   `SUPPORT_EMAIL` (step 4).
6. **Studio name.** The app's public name is Yo Candy Nails (owner decision,
   2026-12-05). After the first deploy, load `/` and check that the page
   title reads "Yo Candy Nails". `getSettings` creates the Settings row with
   that name (`SETTINGS_CREATE` in `src/lib/settings.ts`, from
   `DEFAULT_STUDIO_NAME`); the schema's `@default("Nail Spa")` is the old
   working name, kept only to avoid a schema edit. A title that says
   "Nail Spa" means the row already existed with the old name: set it with
   `PATCH /api/v1/owner/settings` `{"studioName": "Yo Candy Nails"}` as the
   owner. An existing row is never overwritten by code.

### 8.6 Moderation: reporting messages (App Store guideline 1.2)

*Per [ADR 0113](adrs/0113-reporting-is-messages-only-yoyo-moderates-removal-blocks.md).*

Guideline 1.2 asks an app with user-generated content for a way to report
it, a way to block abusive users, and timely action on reports. Here:

- **What can be reported: messages only.** A message is the only text one
  person writes for another to read. The request card and the evening
  briefing are fixed templates (ADR 0111), so there is no generated text to
  report. A client can report Yoyo's messages in her own thread; Yoyo can
  report any client's message. Nobody reports their own message or a system
  line (the studio's record of a notice).
- **The record.** `ContentReport {reporterId, messageId, reason?, createdAt}`,
  unique on `(reporterId, messageId)`, so a repeat answers `200` and adds
  nothing. `reason` is a fixed list (`offensive`, `harassment`, `spam`,
  `other`), never free text: nothing a reporter types is kept or shown. The
  row holds ids only and goes with its message. **The table is the lasting
  record**: the developer reads reports from `ContentReport` (by
  `createdAt`, e.g. the last week's rows), not from logs. Each new report is
  also logged (`[reports] content report <id> on message <id> by
  client|owner`, no text or names), but Vercel keeps logs only briefly, so
  the log line is a nudge, never the trail.
- **Account deletion takes the reports with it.** Deleting a client's account
  wipes her thread (§10.5), and every report on a message in it cascades
  away with the message: hers about Yoyo's messages and Yoyo's about hers.
  Nothing about that thread is left to look up afterwards. Removal (below)
  keeps the thread, and so its reports.
- **A client's report goes to the developer by email, and only there**
  ([ADR 0114](adrs/0114-client-reports-emailed-to-the-developer.md),
  [ADR 0115](adrs/0115-reports-email-only-demo-reports-emailed-demo-accounts-removable-by-script.md)). A client can only report Yoyo's own words, so the
  report is emailed to `SUPPORT_EMAIL` (`src/lib/contact.ts`) and Yoyo is not
  pushed. Once per report: the Notice key `report-email:<reportId>` (channel
  `email`), so a repeat retries a failed send and never repeats a sent one,
  and a failure never fails the report. It is sent after the response
  (`after()`), and a failed or stuck one is resent by the cron tick, or its
  give-up logged as `REPORT EMAIL GIVEN UP` ([ADR 0117](adrs/0117-notice-stores-its-payload-and-the-tick-retries-failed-and-stuck-sends.md), §9). The email is a fixed template of ids
  and facts: report id, message id, reporter role and first name (after
  `personName`, else "name withheld"), reason, time in studio time and UTC,
  and the thread route; never the message text, the address, a phone or an
  email address. Yoyo's own report sends none. Sent with
  `getProviders().email` (§14.5).
- **Who moderates, and how fast.** The developer reads a client's report in
  the email and acts within 24 hours (the app says "We look at every report
  within a day"). Yoyo moderates what clients write: her own report is a
  record and nothing more, because the action open to her is removal. The
  `owner_message_reported` push is no longer sent; the event stays defined
  so old Notice rows for it stay valid.
- **Blocking is removal.** `POST owner/clients/[id]/remove` (§5.5) ends the
  person's sessions, cancels their visits and blocks their Apple `sub` and
  email. A client who wants no more of the studio deletes their account.
- **The App Review demo account** can report like anyone. Its report is
  emailed to the developer too, with "(App Review demo account)" in the
  subject and the first line ([ADR 0115](adrs/0115-reports-email-only-demo-reports-emailed-demo-accounts-removable-by-script.md)), so a reviewer's test of
  Report reaches a person.

---

## 9. Notifications

*Per ADR 0110.*

- `src/lib/notify.ts` is the one place that sends: `notify(userId, event,
  {key, data})` → a push to each of the user's device tokens (APNs env per
  token) and, for a client event, the **in-app record**: a system line in the
  client's thread with Yoyo (`Message.system = true`, `Message.noticeKey =`
  the notice key, §5.6), written once per key. There is no text channel and no
  fallback: a user with no device or with notifications off gets the record
  only. Owner alerts are push only, with no in-app record (Yoyo's own
  screens, Today, Calendar, Requests, Messages and the briefing, are her
  record; ADR 0110's refinement of Q7), and none is sent about the demo account;
  pushes to the demo account's own devices are fine. The channel table is
  in the file's header; the words are in `src/lib/copy.ts`, routes in
  `src/lib/links.ts` ([ADR 0075](adrs/0075-notify-channels-retries-and-partial-delivery.md)).
- **No address in any push or record.** The reminder says "The address is in
  the app."; the address is only behind the window route (§3).
- **The record is the client's history of what we told them.** Yoyo sees the
  same lines in the thread. They never count as unread. A removed or declined
  person has no thread; their record is the stage screen. The member ask's
  lasting record is its "Quick question" card on Visit, which stays until it
  is answered or closed.
- **Notifications off** is accepted (ADR 0110, Q8). The app asks for
  permission early (when the person sends a join request or redeems an
  invite, after admission, or at the first booking, whichever comes first,
  so approval and decline pushes reach them) and shows a "Notifications are
  off" banner while they are off.

| Event | To | Push | In-app record | Route |
|---|---|---|---|---|
| `booking_confirmed` | client | yes | yes | `/bookings/<id>` |
| `booking_changed` | client | yes | yes | `/bookings/<id>` |
| `reminder` | client | yes ("The address is in the app.") | yes | `/bookings/<id>` |
| `booking_cancelled_by_client` | client | yes | yes | `/bookings/<id>` |
| `booking_cancelled_by_owner` | client | yes | yes | `/bookings/<id>` |
| `booking_paused` | client | yes | yes | `/messages` |
| `member_confirmation_ask` | client | yes | the Visit card | `/confirmations/<id>` |
| `request_approved` | client | yes | yes | `/messages` |
| `request_declined` | requester | yes | the stage screen | `/messages` (held by the Router and never applied while the stage isn't `active`, so the app just opens on the stage screen) |
| `message_from_owner` | client | yes | the message itself | `/messages` |
| `owner_new_member` | owner | yes ("New member: Lee, via Kara") | — | `/owner/today` |
| `owner_request_card` | owner | yes | — | `/owner/requests/<id>` |
| `owner_new_booking` | owner | yes | — | `/owner/calendar/<date>` |
| `owner_booking_moved` | owner | yes | — | `/owner/calendar/<date>` |
| `owner_booking_cancelled` | owner | yes | — | `/owner/calendar/<date>` |
| `owner_new_message` | owner | yes | — | `/owner/threads/<clientId>` |
| `owner_message_reported` | owner | not sent since [ADR 0115](adrs/0115-reports-email-only-demo-reports-emailed-demo-accounts-removable-by-script.md) (defined, so old Notice rows stay valid) | — | `/owner/threads/<clientId>` |
| `owner_briefing` | owner | yes | — | `/owner/briefing/<date>` |
| `owner_unpaid_nudge` | owner | yes | — | `/owner/today` |

One send is not a `notify()` event because its recipient isn't a user: a
client's report (the demo account's too, marked) is emailed to the
developer at `SUPPORT_EMAIL`, and to nobody else, under the
Notice key `report-email:<reportId>` with channel `email`
(`sendEmailOnce` in `src/lib/email.ts`; §8.6,
[ADR 0114](adrs/0114-client-reports-emailed-to-the-developer.md),
[ADR 0115](adrs/0115-reports-email-only-demo-reports-emailed-demo-accounts-removable-by-script.md)). No user is ever emailed.

**Retries and give-ups** ([ADR 0117](adrs/0117-notice-stores-its-payload-and-the-tick-retries-failed-and-stuck-sends.md)).
A claim stores the send's payload on its Notice row (`Notice.payload`): for
`notify()` the recipient's user id, the event, the rendered push and the
record line; for an email its `to`, `subject` and `text`. Never the address,
which no push, line or email carries (a test renders every event with an
address set and checks). Only inline sends on an allowlist keep a payload
(`TICK_RESENT_EVENTS` in `notices.ts`): the booking notices to the client
and to Yoyo, `owner-new-member`, `request-approved`, Yoyo's
`request-declined`, `message` and `report-email`. Job-owned keys (reminder,
briefing, unpaid nudge, request card, vouch ask, the cron's decline, sent
with `tickRetry: false`) keep none and are left to their jobs, which
re-check before sending. The cron tick's `noticeRetry` job (§6.2) resends a
`failed` row with attempts left once 5 minutes have passed since its last
attempt, and takes back a row `claimed` for over 10 minutes, counting the
attempt its dead run lost (a stuck row without a payload is only marked
failed, for its job). **Only while it is still true:** before resending,
`noticeTruth.ts` checks the event against current data. A confirmation
needs the booking still `BOOKED` and unchanged; a change needs it `BOOKED`
with this change the latest (`changeCount`); a cancellation needs it still
`CANCELLED`; each of these needs the visit not yet started. The paused notice needs the
no-show and the pause to stand; an approval needs the request `APPROVED` and
the member `ACTIVE`; Yoyo's decline needs `DECLINED` and the requester still
`PENDING`; a new member needs that member `ACTIVE`; a message needs the
message to exist. The report email is always owed. Nothing older than 3 hours
is resent. A notice that fails either test is given up quietly: spent,
payload cleared, `lastError` the reason, one `console.info` with ids (a
report email too old is given up loudly). The sweep stops taking rows after
30 s of wall clock in one tick. One conditional update (`retake` in
`notices.ts`) decides which run gets a row. The resend goes through the same
code (`resendNotice`, `resendEmail`) under the same key, owing only what the
row still owes, to the devices and thread the person has now; the words are
the stored ones, not rebuilt. A stuck send may already have gone out, so a
resend shows once: the line is unique per key, the email carries the key as
Resend's `Idempotency-Key`, and every push carries the key as its
`apns-collapse-id`. The payload is cleared once the row is `sent` or given
up. The attempt that spends a row's third try logs one line with the
notice id, key and channel only; a report email's reads
`[notices] REPORT EMAIL GIVEN UP: …` so it stands out in Vercel's log.
`POST /api/v1/reports` sends its email from `after()`, so a slow email service
never holds the answer.

Gone with ADR 0110: `invite` (the inviter shares the link), `removed` (the
removed person's devices are deleted; the stage screen is the record),
`sign_in_added` and `owner_sign_in_added` (no phone linking), and every text
and text fallback.

- **Every push carries a route**, so a tap opens the right screen:

  ```json
  { "aps": { "alert": { "title": "...", "body": "..." }, "sound": "default",
             "thread-id": "request" },
    "route": "/owner/requests/clx123" }
  ```

  `route` sits top level beside `aps`; `threadId` becomes `aps.thread-id`
  and `collapseId` the `apns-collapse-id` header (dropped when over Apple's
  64 bytes). One builder, `src/lib/providers/apnsPayload.ts`, serves the real
  sender and the Simulator fake, so the Simulator sees what a phone would.
  The payload never holds the address or anything but `aps` and `route`.
- **The real sender** is `src/lib/providers/apns.ts` over `src/lib/push.ts`
  (HTTP/2): an ES256 provider token signed with `dsaEncoding: 'ieee-p1363'`
  and cached for 50 minutes (dropped early when Apple answers
  `ExpiredProviderToken` or `InvalidProviderToken`); the host is chosen per
  token from `DeviceToken.apnsEnv` (`sandbox` → `api.sandbox.push.apple.com`,
  `production` → `api.push.apple.com`), never from a global variable; a
  10-second timeout. A `410 Unregistered` comes back as `unregistered` and
  `notify()` deletes that `DeviceToken`. The provider never throws: its
  `error` is a short code safe for `Notice.lastError` (Apple's one-word
  reason, the HTTP status, `not_configured`, `key_invalid`, `timeout`,
  `network`), never a device token or the key, and neither is logged
  ([ADR 0112](adrs/0112-apns-host-per-token-payload-contract-and-build-check.md)).
- **Device registration:** the app sends `POST /api/v1/devices {token,
  apnsEnv}` once it has a token (and on every launch: iOS may reissue it),
  `DELETE /api/v1/devices {token}` when the person turns notifications off,
  and `{deviceToken}` with sign-out so the phone stops getting the old
  account's pushes (§4). That token is this launch's, else the last one the
  server accepted, kept in `UserDefaults` (a push token is not a secret,
  ADR 0112) so a sign-out before APNs answers still sends it; it is
  forgotten once a sign-out carrying it, or its `DELETE`, is confirmed.
- **Roughly has no tap routing** — no
  `UNUserNotificationCenterDelegate` at all, so every tap just opens the app.
  Here the iOS app sets a delegate at launch, and
  `userNotificationCenter(_:didReceive:)` hands `route` to the same `Router` that
  handles universal links (§10.4). Routes are app paths, not URLs, and unknown
  routes open the landing tab (owner: Today; client: Visit).
- Route table: `/owner/requests/<id>`, `/owner/calendar/<date>`,
  `/owner/threads/<clientId>`, `/owner/briefing/<date>`, `/owner/today`,
  `/bookings/<id>`, `/messages`, `/confirmations/<id>`.
- No text links: the only universal link is the invite, `/i/<code>` (§10.4).
- Messages: iOS refreshes the thread on open and on push. No websockets.

---

## 10. iOS

### 10.1 Project

- **XcodeGen.** `ios/project.yml` is the source of truth; `ios/*.xcodeproj` is
  gitignored and generated (`cd ios && xcodegen generate`). Anything done in
  Xcode's settings UI is lost on the next generate (Roughly).
- Target `NailSpa`, tests `NailSpaTests`, iOS 17+, iPhone only
  (`TARGETED_DEVICE_FAMILY: "1"`; the universal default makes iPad screenshots
  mandatory — Roughly).
- **Bundle ID `dev.myhumblecoder.nailspa`, team `S84D3BXRYL`** (same team as
  Roughly; Thomas Gooch's individual Apple Developer membership, so the App
  Store seller is "Thomas Gooch"). **The prefix is provisional (ADR 0021) until
  the App ID is registered** — decide before registering, because the Bundle ID is baked into
  the App ID, Sign in with Apple, the APNs topic and the server's
  `AUTH_APPLE_BUNDLE_ID`/`APNS_BUNDLE_ID`, and cannot be changed on an App
  Store record afterwards.
- `MARKETING_VERSION` must equal the App Store Connect version;
  `CURRENT_PROJECT_VERSION` comes from the CD run number (Roughly).
- Debug/Release split for `aps-environment` (`development`/`production`) via
  `APS_ENVIRONMENT` build setting, exactly as Roughly does; the app also reports
  `apnsEnv` with its device token (§ schema `DeviceToken.apnsEnv`).
- Entitlements: `com.apple.developer.applesignin`, `aps-environment`,
  `com.apple.developer.associated-domains: applinks:$(APP_DOMAIN)`.
  `APP_DOMAIN` is a per-configuration build setting, `yocandynails.beauty`
  in Debug and Release; it also reaches Info.plist as `NailSpaAppDomain` for
  the Router ([ADR 0118](adrs/0118-ios-privacy-manifest-and-app-domain-for-universal-links.md)).
  Associated Domains must be enabled on the App ID (an owner action) before a
  signed build carries the entitlement.
- Packages: none (per ADR 0110 the `GoogleSignIn-iOS` package, its URL
  scheme and `GIDClientID` are removed).

### 10.2 Sign-in

*Per ADR 0110.*

Sign in with Apple only; no Google button. Apple sends `fullName` on first
authorization only; the app forwards it every time and the server keeps the
first (§2.3). Sign-in leads straight to the stage the server reports; there
is no phone step. If Apple gave no name, the terms screen asks for one
(required, prefilled with any name the server holds) and saves it with
`PATCH /api/v1/me` before accepting. A `409 needs_name` from
`terms/accept`, the join request or an invite redeem is never a dead end:
the app shows the terms screen with its name field (in front of the stage's
own screen, until the name is saved and the terms accepted again), then
the stage's screen comes back. Session token in the
Keychain, `kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly` (Roughly
`TokenStore`).

The app asks for notification permission early (when the person sends a join
request or redeems an invite, after admission, or at the first booking,
whichever comes first) and shows a "Notifications are off" banner while they are off
(§9).

### 10.3 Structure

- `Networking/APIClient.swift` (Roughly shape: bearer only, no other
  credentials, no cookies, an ephemeral `URLSession` with no disk cache; a
  401 on a call that carried the session clears the token, if the store still
  holds that same token, and awaits `onUnauthorized` on the main actor so
  `AppState` signs out; a 401 on an unauthenticated call, or one for a token
  already replaced by a newer sign-in, leaves the session alone; `{error, message}` bodies
  become `APIError.server`), `Models/APIModels.swift` (`Stage` and `Role`
  decode unknown values as `.unknown`, so a new server value never breaks a
  live build).
- `State/AppState.swift`: holds `me`; `RootView` switches on `me.stage`, then on
  `me.role` for `active` — owner tabs (Today, Calendar, People (Clients |
  Requests), Messages, Settings;
  [ADR 0065](adrs/0065-owner-tabs.md)) vs client tabs (Visit ("My appointment"),
  Messages, Invite (level-1 only, absent otherwise), Account;
  [ADR 0064](adrs/0064-client-home-my-appointment.md),
  [ADR 0066](adrs/0066-invite-hidden-for-level-2.md)). Booking is a sheet
  opened from Visit, not a tab. The booking card shows **Show address** only
  when `canShowAddress` is true (per ADR 0110, §3); the fetched address lives
  in memory only and is cleared on background and sign-out. The Invite tab is
  a name field, **Create link**, then the share sheet. Yoyo's Settings (S9.8)
  load `owner/settings`, which carries the phrase and the address, into
  `OwnerSettingsStore` on `AppState`: memory only, cleared on background and
  at the end of a session like a client's shown address. The address is shown
  only on Settings › Home, and only while the app is in front. A save sends
  only the changed fields; new studio terms are confirmed first and then
  reload `/me`, since they put Yoyo at `needs_terms` too.
- Pure logic (slot formatting, stage → screen, route parsing) in plain types
  with XCTest coverage.
- The API base URL is a per-configuration build setting (Debug:
  `http://localhost:3000`, Release: `https://yocandynails.beauty`, the same
  domain as the website and `APP_DOMAIN`; §14.2). Changing the
  domain later means only new builds follow it (Roughly's "domain is in more
  places than the code").

### 10.4 Links

*Per ADR 0110.*

- Universal links on `https://<domain>/i/*` (invite) only, via
  `/.well-known/apple-app-site-association` served by a Next route with
  `Content-Type: application/json`. The app ID is
  `<APNS_TEAM_ID>.dev.myhumblecoder.nailspa`; without a valid `APNS_TEAM_ID`
  the route answers `404`. There is no `/m/*`.
- One `Router` handles `onOpenURL` and push routes. An invite link opened
  signed-out holds the code through sign-in and terms, then redeems.
  The Router hands the code to `AppState` (`InviteFlow`), which holds it in
  memory, shows the landing (inviter's first name, or the one "isn't
  working" line) in front of sign-in and terms, and redeems at the first
  stage after terms (`needs_door`, `request_pending`, `request_declined`,
  or `active` as a no-op), then reloads `/me`. A `removed` person sends
  nothing and sees what a declined one's refused redeem shows. Signing
  out, or a 401, forgets the code ([ADR 0109](adrs/0109-ios-invite-code-held-by-appstate-redeemed-after-terms.md)).
- `ios/NailSpa/Navigation/` ([ADR 0082](adrs/0082-router-held-routes-and-push-tap-ui-test.md)):
  `Router.parse(path:)`/`parse(url:)` → `AppRoute`; `Router.target(for:on:)`
  picks the tab and stack per role. A route that arrives before stage
  `active` (signed out, onboarding, a cold-launch tap) is held and applied
  once it is; routes for the other role open the landing tab like unknown
  ones. `https` URLs count only on the API base URL's host and on
  `APP_DOMAIN` (`AppConfig.linkHosts`, ADR 0118), so links would still route
  if the API moved off the domain; in Release today the two are one host.
  `www.` and `http` are not ours.
  `nailspa://` is handed to the Router only in Debug. `NotificationDelegate` is set in
  `application(_:didFinishLaunchingWithOptions:)` so a tap that launches the
  app is not lost, and shows banners in the foreground. A detail screen's 404
  calls `Router.detailFetchFailed`, which pops to the tab root with the
  ux-design §4.10 banner. A request card opened to decide (a push, a link,
  the Ready list) that loads already decided counts as gone the same way;
  the Decided list opens it read-only. A request route selects People ›
  Requests (`Router.peopleSection`) and bumps `requestPings`, which reloads
  the People badge ([ADR 0099](adrs/0099-ios-request-card-gone-by-status-and-refusal-copy.md)).
  Ids in routes must match `[A-Za-z0-9_-]{1,64}`
  and dates must be real calendar dates, or the route is unknown.
- A push that arrives while the app is open goes to `Router.received(path:)`
  (from `willPresent`): it navigates nowhere, but a `/messages` or
  `/owner/threads/<id>` route (the latter for the owner only) bumps
  `messagePings`, and Yoyo's inbox and Messages badge reload. A thread
  reloads on a ping only if it is the one the ping is about **and** the top
  of the selected tab (`Router.reloadsOnPing`): reading a thread marks the
  other side's messages read (ADR 0093), so a thread left open in another
  tab waits and reloads when it appears again. A tap on a message route
  bumps the ping too, since re-selecting the thread already on screen
  changes nothing SwiftUI can see (S10.3, ADR 0012).
  A `/confirmations/<id>` route for an active client, arriving or tapped,
  bumps `vouchPings`, and so does an answer on the confirmation screen: the
  "Quick question" cards on Visit reload
  ([ADR 0101](adrs/0101-ios-join-form-checks-body-rules-and-vouch-card-opens-confirmation.md)).
- **Rule:** a detail story that builds an API path from a routed id
  percent-encodes it, even though the Router already restricts ids.
- If the app is not installed, the invite URL is a landing page that says
  what the link is (inviter's first name, or the generic message), "Get the
  app" with the App Store download, then "After installing, tap your link
  again" ([ADR 0091](adrs/0091-website-is-a-landing-page-ios-only-client.md)).

### 10.5 Account deletion, privacy

- Account → Delete account, confirm twice, `DELETE /api/v1/me` with
  `{confirm: "DELETE"}`. Token cleared only after the server confirms (Roughly).
  Built (S12.3, #52; [ADR 0116](adrs/0116-account-deletion-reauthorizes-with-apple-and-is-offered-on-every-screen.md),
  which amends ADR 0041's "no extra step"): the question (ux-design §4.8) is a sheet, reachable from
  Account and from every stage screen without tabs (terms, join, request
  sent, the closed screen), so a removed person can delete too. Its
  **Delete account** runs Apple's sheet again for a fresh
  `authorizationCode` (the second confirmation); closing the sheet deletes
  nothing, while an Apple failure deletes without a code (the server records
  `no_code`). On the server's `200` the app clears the session, the saved
  push token (`DeviceTokenStore`; the server deleted the device rows), any
  address shown and the held invite code, and the sign-in screen says "Your
  account has been deleted." The owner's Settings say why she can't delete
  instead of offering the button (`owner_cannot_delete`, ADR 0105).
- **Sign in with Apple token revocation:** Apple expects apps that use SIWA to
  revoke the user's Apple tokens on account deletion (REST
  `appleid.apple.com/auth/revoke`), which needs an authorization code exchanged
  with a client secret — the one secret we otherwise avoid. v1 plan: the app
  sends the fresh `authorizationCode` with the delete request; the server
  exchanges and revokes using a client secret JWT minted on the fly from a
  Sign in with Apple **key** (`.p8`, does not expire — it is the *client secret*
  JWT that expires, and we mint it per call). Confirm against current App
  Review guidance in M5.
  Built (S12.1, [ADR 0105](adrs/0105-account-api-deletion-details-and-apple-revoke-ledger.md)):
  the revoke runs in `after()`, once the deletion has committed and the
  answer is sent, only for a user with an Apple `Account`; it exchanges the
  code at `/auth/token` and revokes the refresh token at `/auth/revoke`. Its
  outcome is one `Notice` row (`apple-revoke:<userId>`, channel `apple`,
  `sent` or `failed` with an error code such as `no_code` or
  `token_invalid_grant`, never the code). A failure never blocks or undoes
  the deletion and is not retried: the code is single-use, so a failure is
  written with `attempts = MAX_ATTEMPTS` and `retryable()` never lists it.
  **Only the account's own grant is revoked** (#175): `deleteAccount` reads
  the Apple `Account`'s `providerAccountId` (its `sub`) before deleting the
  row and hands it to the revoke. After the exchange, the provider reads the
  `sub` of the `id_token` in Apple's answer and revokes only if it matches.
  If the phone has switched Apple IDs since sign-up, the fresh code is the
  other ID's: nothing is revoked and the row records `sub_mismatch`. An answer
  with no `id_token` records `id_token_missing`, and one that can't be read
  records `id_token_invalid`. Nothing is revoked in either case. All three are
  `failed` and spent, like `no_code`, and the account is deleted all the same.
  The `id_token`'s signature isn't checked here: it arrives in Apple's
  own answer, over TLS, to a request we authenticated with our client secret,
  which OpenID Connect Core §3.1.3.7 accepts in place of the signature (tokens
  a client hands us are still verified against Apple's keys, §2). Neither
  `sub` is logged or stored.
- `PrivacyInfo.xcprivacy` (`ios/NailSpa/`, copied to the bundle root;
  [ADR 0118](adrs/0118-ios-privacy-manifest-and-app-domain-for-universal-links.md)):
  no tracking, no tracking domains; collected, linked, app functionality
  only: name, email address, physical address (the studio address Yoyo
  enters), user ID (Apple `sub`), device ID (the APNs token), purchase
  history (bookings and the paid mark), other user content (messages, join
  requests, vouch answers, invite labels, owner notes and settings) and
  customer support (message reports). No phone number (per ADR 0110), no
  location, no payment info. Declare
  `UserDefaults` (`CA92.1`): it holds the push token last registered, for
  sign-out to send before APNs answers (#161); no other required-reason API
  is used. `PrivacyManifestTests` pins the set, and
  `check-release-build.sh` fails a Release build without the file. Must match
  App Store Connect's privacy answers and `/privacy` (Roughly).

### 10.6 Distribution and App Review

- **TestFlight first.** Yoyo installs via an external TestFlight group (one
  tester, no public link). CD is a manual `workflow_dispatch` that spends a
  build number (Roughly `ios-cd.yml`, `RELEASING.md`).
- **Invite-only review (per ADR 0110):** App Review must reach every feature.
  The reviewer signs in with their own Apple ID and redeems a **reusable demo
  invite code** written in the review notes; its redeemer becomes
  `isDemo = true`. An owner-run script that refuses a local database recreates
  the code before each submission (§5.3):

  ```bash
  DATABASE_URL='<production url>' LINK_BASE='https://<domain>' pnpm demo:invite
  ```

  It prints the code and the link once; the link goes in the review notes.
  `pnpm demo:invite --revoke`, run the same way after the review, closes it;
  add `--end-sessions` to also sign every demo account out (§5.3). If a
  code leaked, `--revoke --remove-demo-accounts` removes every demo account
  and blocks its Apple ID for good ([ADR 0115](adrs/0115-reports-email-only-demo-reports-emailed-demo-accounts-removable-by-script.md)); it needs
  production's key inline, and a later run lifts no block:

  ```bash
  read -rs IDENTITY_HMAC_KEY; export IDENTITY_HMAC_KEY   # paste the key: not echoed, not in history
  DATABASE_URL='<production url>' pnpm demo:invite --revoke --remove-demo-accounts
  unset IDENTITY_HMAC_KEY
  ```

  Run the same command once more before the `unset`: a demo redeem that
  raced the first run is removed by the second, which reports `Removed 0`
  once none is left. After that, the next review notes ask for an Apple ID not used with this
  app before. A report from the demo account is emailed to the developer,
  marked "(App Review demo account)" (§8.6).
  Until `ios/REVIEW-NOTES.md` exists, the draft for its fenced block: "This
  app is invite-only. To reach every client feature: 1. Sign in with Apple.
  2. Accept the terms (enter a name if asked). 3. Open this invite link on
  the device: `<link>`. Your account becomes a demo account: its bookings
  never take a real client's day, and it shows a sample address. Deleting the
  account removes it; the link still works until it expires."  The demo account is exempt from the
  address window: it sees the fixed placeholder `DEMO_ADDRESS` on any
  upcoming `BOOKED` visit at any time, and never the real address (§3). Demo bookings never hold a day and are
  hidden from Yoyo's calendar (`dayHold` stays null), so a reviewer booking on
  Tuesday does not take Tuesday from a real client. Owner mode is explained in
  the review notes with a screen recording; it is restricted to one person by
  design. Reviewer notes live in `ios/REVIEW-NOTES.md`, with the Roughly rule
  that only the fenced block is sent to Apple.
- **User-generated content (guideline 1.2):** Report on a message. The
  developer moderates a client's report, which reaches them by email and is
  acted on within a day; Yoyo moderates what clients write through removal,
  which is the block (§8.6, [ADR 0115](adrs/0115-reports-email-only-demo-reports-emailed-demo-accounts-removable-by-script.md)). Age rating: Messaging and
  Chat = Yes.
- **Recommend Unlisted App distribution** (request after the first approval):
  the app is reachable only by direct link, never in search — the natural fit
  for a private studio, and it sidesteps "app for a single business" questions.

---

## 11. Testing

| Layer | Tool | What |
|---|---|---|
| Pure rules | Vitest | `membership.ts` (stages, depth, canInvite), `availability.ts` (slots, end-by-14:00, window from tomorrow), `studioTime.ts` (DST), `nameMatch.ts`, `rates()`, invite hashing, `addressWindow.ts` (16:59 / 17:00 the day before, 23:59 / 00:00 after the visit day, `COMPLETED` on and after the day, DST evenings) |
| Routes | Vitest, `vi.mock('@/lib/db')` / `vi.mock('@/lib/apiAuth')` (Roughly `devices/route.test.ts` pattern) | 401/403/404 shapes, body never chooses the owner of a write, `409 day_taken` on `P2002`, no-enumeration responses identical (the address route's refusals byte-for-byte) |
| Leak guards | Vitest | Every `owner/**/route.ts` handler calls `requireOwner`; client DTO keys exclude owner fields |
| Database | Real Postgres (`pnpm test:db`): the local Docker one, and a service container in CI's `db` job | What a mock cannot prove: the `dayHold` unique index under concurrent inserts, the owner-bootstrap advisory lock, two redeems of one invite at once, `Message.noticeKey` under a retried notice, cron jobs and reminders on real rows |
| Guards | Vitest | Dev routes 404 in production; fake providers refused in production; seed refuses non-localhost |
| iOS unit | XCTest | Route parsing, stage → screen, slot/date formatting in the studio zone, `APIClient` against a stub `URLProtocol` |
| iOS end to end | XCUITest against the local stack (§14.8) | One smoke test per flow, via `scripts/ios-test.sh ui` |

CI (mirrors Roughly):

- `.github/workflows/ci.yml` — `pull_request` to `main`/`develop` and `push` to
  both; `paths-ignore: ios/**, .github/workflows/ios.yml`; Node 24, pnpm from
  `packageManager`, dummy `DATABASE_URL` for `prisma generate`; runs
  `pnpm install --frozen-lockfile`, `lint`, `build`, `typecheck`,
  `pnpm exec vitest run` (not `pnpm test -- --run`; Roughly lesson). A
  second job, `db` (ADR 0106), runs beside it on the same triggers: a
  `postgres:16` service container with a healthcheck, a literal `localhost`
  `DATABASE_URL` checked by `assertLocalDatabase` before anything runs, dummy
  CI-only values for the variables the tests read (no secrets, no Vercel or
  Neon URL), then `pnpm db:push`, `pnpm db:seed`, `pnpm test:db`.
- `.github/workflows/ios.yml` — the exact inverse paths, plus
  `scripts/ios-test.sh` (it drives the job); `macos-26`; `brew install
  xcodegen`, then `scripts/ios-test.sh unit` (`xcodegen generate`, the first
  available iPhone simulator by UDID, `xcodebuild test
  -only-testing:NailSpaTests ... CODE_SIGNING_ALLOWED=NO`); then
  `ios/scripts/check-dev-sources.sh` (and its test), and a Release
  simulator build at `-Onone` checked by `ios/scripts/check-release-build.sh`
  for no dev-only keys, scheme or `/api/dev/` strings (§14.2), an icon, a
  privacy manifest, and an API origin and app domain on real hosts (no
  reserved names, `.local` or IP literals). `check-release-build.test.sh`
  proves each rule fails on a throwaway bundle; pointed at a Debug build the
  check fails too.
- `.github/workflows/ios-cd.yml` — manual (`workflow_dispatch`) TestFlight
  upload, run only with the owner's OK. `macos-26`; secrets checked first;
  `xcodegen generate`; the distribution certificate in a throwaway keychain;
  the App Store profile fetched or created through the API by
  `scripts/install-provisioning-profile.mjs` (an App Manager key, no cloud
  signing), refusing one without an entitlement the app declares; a Release
  archive with manual signing and `CURRENT_PROJECT_VERSION` = run number;
  `check-release-build.sh --signed` on the archived app and on the exported
  `.ipa` (production `aps-environment`, `applinks:<APP_DOMAIN>`, no
  `get-task-allow`); upload with `altool`. Steps, secrets and owner
  prerequisites: `ios/RELEASING.md`.

**Definition of Done** (exact commands in `AGENTS.md`):

```bash
pnpm lint && pnpm build && pnpm typecheck && pnpm exec vitest run
pnpm test:db                  # also run by CI's db job; against your own database
scripts/ios-test.sh unit      # every iOS change
scripts/ios-test.sh ui        # iOS flow changes, and API changes a flow uses
```

---

## 12. Branching and release

`feat/*`, `fix/*`, `docs/*`, `chore/*` → PR to `develop` → release PR
`develop → main`. Vercel's Git integration deploys `main` to production on
push, immediately, running the schema push on the way.

**Exposure, stated plainly (Roughly lesson):** the repository is private on
GitHub's free plan, which offers no branch protection or rulesets for private
repos. Nothing *prevents* a direct push to `main` or merging a red PR; CI on
`main` only reports afterwards. The defences are practice plus two local
guards copied from Roughly: `.githooks/pre-push` (refuses pushes to `main`,
enabled by a `prepare` script) and `.claude/hooks/guard-bash.mjs` (denies
agents the push and `--no-verify`). If the org moves to GitHub Team, require
both CI workflows behind a skip-safe gate job — a required check that is
path-filtered never reports and blocks forever.

---

## 13. Repository layout

*Per ADR 0110.*

```
nail-spa/
├── AGENTS.md, CLAUDE.md            how work moves; CLAUDE.md is `@AGENTS.md`
├── docs/
│   ├── PRD.md                      what
│   ├── architecture.md             how (this file)
│   ├── ux-design.md                screens and design tokens
│   └── local-testing.md            the local end-to-end walkthrough
├── prisma/schema.prisma, seed.ts   db push, additive only; seed is localhost-only
├── scripts/vercel-build.mjs        guarded schema push, then next build
├── scripts/demo-invite.ts          `pnpm demo:invite`: the App Review demo invite (owner-run, §10.6)
├── scripts/ios-test.sh             unit / ui / all on the first iPhone simulator
├── scripts/sim-push.sh             send a route-carrying push to the booted Simulator
├── vercel.json                     build command + hourly cron
├── docker-compose.yml              local Postgres :5433
├── src/
│   ├── app/
│   │   ├── page.tsx                landing page with the App Store badge (ADR 0091)
│   │   ├── i/[code]/               the invite link opened without the app:
│   │   │                           "Get the app" (ux-design §3.2, ADR 0110).
│   │   │                           No web sign-in or client screens
│   │   ├── privacy/ terms/ support/  public placeholder pages Apple requires
│   │   ├── dev/                    outbox + persona sign-in pages (dev only, §14)
│   │   ├── .well-known/apple-app-site-association/route.ts   /i/* only
│   │   └── api/
│   │       ├── cron/tick/route.ts
│   │       ├── dev/                signin, personas, outbox, clock, notify (404 in prod)
│   │       └── v1/                 the JSON API (§4); owner/** is owner-only
│   ├── components/                 our own small UI components (no shadcn)
│   └── lib/
│       ├── db.ts  apiAuth.ts  identity.ts  signIn.ts  nativeSignIn.ts
│       ├── membership.ts  invites.ts  joinRequests.ts  nameMatch.ts  blocklist.ts
│       ├── booking.ts  availability.ts  studioTime.ts  settings.ts  addressWindow.ts
│       ├── notify.ts  notices.ts  copy.ts  links.ts  aasa.ts  push.ts  devices.ts
│       ├── rateLimit.ts  dto.ts  clock.ts  devTools.ts  contact.ts
│       ├── providers/              push, appleRevoke: real + fake (§14.5); no model (ADR 0111)
│       └── *.test.ts               beside the code they test
├── ios/
│   ├── project.yml                 source of truth (no .xcodeproj in git)
│   ├── scripts/                    debug-plist.sh (Debug-only plist keys),
│   │                               check-dev-sources.sh, check-release-build.sh
│   │                               (CI leak checks)
│   ├── NailSpa/                    App.swift, Networking/, State/, Models/,
│   │                               Views/Owner/, Views/Client/, Views/Onboarding/,
│   │                               PrivacyInfo.xcprivacy, NailSpa.entitlements
│   ├── NailSpaTests/  NailSpaUITests/
│   ├── RELEASING.md  SUBMITTING.md  REVIEW-NOTES.md  STORE-LISTING.md   (M5)
├── .github/workflows/ ci.yml  ios.yml  ios-cd.yml
├── .githooks/pre-push
└── .claude/ agents/  hooks/guard-bash.mjs  settings.json
```

Nobody has a **web UI** in v1: clients and the owner use the iOS app
([ADR 0091](adrs/0091-website-is-a-landing-page-ios-only-client.md)). The API
is still plain HTTP with cookie sessions, so a web client could be added later
without server changes.

---

## 14. Local development and testing

*Per ADR 0110.*

**Requirement (owner):** every flow must run end to end on one Mac — the iOS
Simulator against a local backend — with no real APNs or Apple. Real providers stay optional locally, and nothing in this section
changes what production runs. Walkthrough: [local-testing.md](local-testing.md).

### 14.1 The local stack

```
 iOS Simulator (Debug build) ──http://localhost:3000──▶ pnpm dev (DEV_AUTH=1, fakes)
   persona picker (DEBUG only)                            │
   nailspa:// links via simctl openurl                    ├──▶ Docker Postgres :5433
   pushes via simctl push ◀── fake push provider ─────────┤
                                                          └──▶ dev outbox (/dev/outbox)
```

- `docker compose up -d` → Postgres on `localhost:5433`; `pnpm db:reset` (push
  schema with `--force-reset`, then seed) and `pnpm dev`.
- **The Simulator reaches the Mac's `localhost` directly**, so Debug builds use
  `http://localhost:3000`. (A physical iPhone would need the Mac's LAN name or a
  tunnel; not part of the daily loop.)

### 14.2 iOS: base URL and ATS, by build configuration

Roughly compiles the production URL in unconditionally, which is why its app
cannot be pointed at a local server. Here the base URL is a **build setting**:

```yaml
# ios/project.yml (NailSpa target)
configs:
  Debug:   { API_BASE_URL: "http://localhost:3000", APS_ENVIRONMENT: development }
  Release: { API_BASE_URL: "https://yocandynails.beauty", APS_ENVIRONMENT: production }
```

`Info.plist` carries `NSApiBaseURL = $(API_BASE_URL)`, read once by
`AppConfig.apiBaseURL`. A Debug launch argument `-APIBaseURL <url>` overrides it
(UI tests, a LAN IP).

App Transport Security blocks plain `http`. The exception is
**`NSAppTransportSecurity → NSAllowsLocalNetworking = YES`** (local hosts only;
ATS stays on for the internet), and it is added **in Debug only** by a
`postBuildScripts` phase in `project.yml` that runs PlistBuddy on the built
`Info.plist` when `$CONFIGURATION = Debug` (Run Script phases run before code
signing). The same phase adds the `nailspa` URL scheme (§14.6). The checked-in
`Info.plist` has neither, so a Release build cannot carry them by mistake;
`ios.yml` builds Release for the simulator and fails if the built `Info.plist`
contains `NSAppTransportSecurity` or the `nailspa` scheme, or if the bundle
contains the string `/api/dev/`. The same check refuses a Release
`NSApiBaseURL` that is not an `https` origin or sits on a reserved or local
name (`.invalid`, `.test`, `.example`, `localhost`, `example.com`/`.net`/`.org`,
`.local`) or an IP literal, such as the `nailspa.invalid` placeholder Release
carried before the production domain was set; `NailSpaAppDomain` gets the same
rule. `ios-cd.yml` runs it with `--signed` on the archive it uploads, which
also checks the signature's `aps-environment` and `applinks` entitlement.

Dev API calls are kept out of Release by the source tree, not only by
`#if DEBUG`:

- **Every Swift file that mentions `/api/dev` lives in `ios/NailSpa/Dev/`**
  (and wraps its code in `#if DEBUG` as well). Release excludes that folder
  from compilation (`EXCLUDED_SOURCE_FILE_NAMES: "*/NailSpa/Dev/*"` under
  `configs: Release` in `project.yml`).
- `ios/scripts/check-dev-sources.sh` fails CI if `/api/dev` appears in any app
  Swift file outside `NailSpa/Dev/`; `check-dev-sources.test.sh` proves it
  fails on such a file.
- The binary check is the backstop and runs on a Release build made with
  `SWIFT_OPTIMIZATION_LEVEL=-Onone`. With optimisation on, Swift builds string
  literals of 15 bytes or fewer (`"/api/dev/clock"`) inline as instructions,
  so they never appear as bytes and a grep of an `-O` binary misses them.
  `-Onone` keeps them as strings; `DEBUG` stays off.

### 14.3 Dev sign-in as personas

`POST /api/dev/signin {persona}` mints an ordinary `Session` for a seeded user
and returns `{token}` (iOS) and sets the session cookie (web, from `/dev`).
`GET /api/dev/personas` lists them.

**Hard guard**, in one function `devToolsEnabled()` used by every `/api/dev/*`
route and `/dev/*` page:

```ts
process.env.NODE_ENV !== 'production' && process.env.DEV_AUTH === '1'
```

Otherwise the route answers **404** (not 403: it should look absent). Every
Vercel deployment — preview included — runs `next build` and therefore
`NODE_ENV=production`, so the routes are dead there even if someone sets
`DEV_AUTH`. A test imports each dev route with `NODE_ENV=production`,
`DEV_AUTH=1` and asserts 404. Personas are found by fixed ids
(`persona_owner`, ...) that only the seed creates.

On iOS, the persona picker and its API calls are wrapped in `#if DEBUG`, so
they are not compiled into Release at all (checked by the strings test above).
Real Sign in with Apple still appears on the sign-in screen and works in the
Simulator when an Apple ID is signed into it, but nothing requires it.

Personas seeded:

| Persona id | Who | Stage | Exercises |
|---|---|---|---|
| `persona_owner` | Yoyo, depth 0 | active, OWNER | owner mode, cards, calendar, settings |
| `persona_l1` | Kara Lee, depth 1, invited by Yoyo | active | booking, inviting, vouching (she is asked about Priya) |
| `persona_l2` | Mia Chen, depth 2, invited by Kara | active | booking; cannot invite; paused after 2 no-shows (toggle via owner) |
| `persona_requester` | Priya Shah | request_pending | request status; her card for the owner |
| `persona_newcomer` | Nina | needs_terms | terms, redeem the seeded invite |
| `persona_removed` | Rae (removed, blocklisted) | removed | neutral removed screen; block-list flags |
| `persona_demo` | App Review account, `isDemo` | active | demo bookings never hold a day; the placeholder address |

Seeded users carry no phone numbers that anything reads (per ADR 0110).

### 14.4 Seed: `pnpm db:seed`

*Per ADR 0110.*

`prisma/seed.ts` (run with `tsx`). **Refuses to run unless `DATABASE_URL`'s
host is `localhost` or `127.0.0.1`.** Idempotent: every row has a fixed id. In
one transaction it upserts the settings row, the menu and the personas (every
column reset, so a persona that went through a flow starts over), and deletes
and recreates what the personas own (bookings, invites, requests, messages,
notes) and the closed days; it empties `RateLimit` (so repeated test runs
never hit a window left from the last one); it clears block-list rows for every seeded
email and Apple `sub` except Rae's, and turns off any service not in its menu. Users who
signed in for real are left alone; if one of their bookings holds a day the
seed needs, the seed stops and names the booking and date, changing nothing. All
dates are relative to the dev clock's studio today (`DEV_NOW` moves them), so
a seed from last month is not stale. It creates:

- `Settings` (studio terms v1, Venmo handle, a fake address).
- A four-item service menu: `svc_gel` Gel manicure, `svc_polish` Classic
  manicure, `svc_pedicure` Spa pedicure, `svc_fullset` Gel full set (90 minutes,
  to exercise end-by-14:00).
- The personas above and the invite tree Yoyo → Kara → Mia.
- An unredeemed invite from Kara labelled "Nina" (`toPhone ""`), with a
  **fixed dev code** printed by the seed (`nailspa://i/DEVINVITE0000000000000`),
  and an expired one (`nailspa://i/DEVEXPIRED000000000000`, also printed).
- Priya's `CONFIRMING` request naming "Kara Lee" (matched, unanswered) and
  "Jen S." (unmatched), deadline in 47 hours; plus a `WITH_OWNER` request with
  facts and a summary so the card screen has content immediately (requester
  Jamie Ortiz, `seed_requester_jamie`: a seeded user but not a persona).
- Bookings (respecting `maxUpcoming = 1`): Kara has **one upcoming** visit,
  tomorrow 10:00 (`BOOKED`, drives the reminder), and **one past** visit
  (`COMPLETED`, paid, last month); Mia last week `COMPLETED` unpaid and `NO_SHOW` twice
  (so she is paused); a `CANCELLED` one.
- Closed days: the first Sunday on or after today+6, and Monday to Wednesday
  the week after (at most today+22). So `<+3>` and `<+5>` are always open,
  whatever weekday you seed on; "next Sunday" in the stories means this one.
- Message threads for Kara and Mia (one unread each way), owner notes on Mia.
- Rae's `BlockedIdentity` rows for her email and Apple `sub`
  `dev-apple-sub-rae` (HMAC under the dev `IDENTITY_HMAC_KEY`, through
  `src/lib/blocklist.ts`), and an apple `Account` row linking that sub to her.
- The App Review account (`persona_demo`) is depth 2 (`joinedVia REQUEST`), so it
  can never invite.
- A fake device for Yoyo (`DeviceToken` `dev-owner-device`, `sandbox`), so
  owner pushes reach `/dev/outbox`.
- It deletes the `Notice` rows whose keys name a seeded booking id, because
  those ids are reused on every seed; otherwise a re-seeded booking's change or
  cancel notice would be skipped as a duplicate.

Every `dayHold` comes from `booking.dayHoldFor`. `prisma db seed` runs the same
script (`migrations.seed` in `prisma.config.ts`).

`pnpm db:reset` = `prisma db push --force-reset --skip-generate && pnpm db:seed`,
with the same localhost guard.

### 14.5 Provider seams and fakes

*Per ADR 0110.*

Each external service sits behind one small interface in `src/lib/providers/`,
chosen once per process by env. Business code never imports APNs or Resend
directly.
There is no Twilio seam (no phone codes and no texts) and no AI seam (no
model, [ADR 0111](adrs/0111-deterministic-only-no-ai.md)).

| Seam | Interface | Real | Fake (local default) |
|---|---|---|---|
| Push | `sendPush(device, {title, body, route, threadId?, collapseId?})` → `{ok, unregistered, error?}`, never throws | APNs (`providers/apns.ts` over `push.ts`, host per token) | Console + dev outbox; with `SIM_PUSH=1` also runs `xcrun simctl push booted <bundle> <payload>` so the booted Simulator shows the real banner and tap routing. The token `FAKE_PUSH_UNREGISTERED_TOKEN` (`dead` × 16) answers `410 Unregistered`, so the dead-token path runs locally; `FAKE_PUSH_FAILING_TOKEN` (`fa11` × 16) fails every send and stays registered, so a retry and a give-up can be watched ([ADR 0117](adrs/0117-notice-stores-its-payload-and-the-tick-retries-failed-and-stuck-sends.md)) |
| Apple revoke | `revoke(authorizationCode, now, expectedSub)` → `{ok, error?}`, never throws; revokes only when the exchanged `id_token`'s `sub` is `expectedSub` (#175) | Apple's `/auth/token` + `/auth/revoke` (`providers/appleRevoke.ts`, `fetch`, client secret minted per call) | Dev outbox entry of kind `revoke`; the code `fail` answers `token_invalid_grant` and the code `other-apple-id` answers `sub_mismatch` (nothing in the outbox), so both failure paths run locally |
| Email ([ADR 0114](adrs/0114-client-reports-emailed-to-the-developer.md)) | `send({to, subject, text, idempotencyKey?})` → `{ok, error?}`, never throws | Resend's `POST /emails` (`providers/resend.ts`, `fetch`, `RESEND_API_KEY`, from `EMAIL_FROM`, the key as `Idempotency-Key`); `not_configured` without its variables | Dev outbox entry of kind `email`, `to` the address, body the subject and text; nothing is sent. With `FAKE_EMAIL_FAIL=1` (read on each send) every send answers `fake_failure` and nothing is recorded |
| Clock | `now()` | `new Date()` | `DEV_NOW` env, or `POST /api/dev/clock {now}` / `{reset:true}` at runtime |

Selection (`PUSH_PROVIDER`, `APPLE_REVOKE_PROVIDER`, `EMAIL_PROVIDER` = `fake` | real):
default is **fake when `NODE_ENV !== 'production'`**, real otherwise. In
production a `fake` value **throws at startup** — a misconfigured production
must fail loudly, not notify nobody. A leftover `LLM_PROVIDER` is not read.
Locally each real provider can be switched on singly to check that
integration.

In code: `getProviders()` from `src/lib/providers/index.ts` returns
`{push, appleRevoke, email}`, chosen once when the module loads. The real
values are `apns`, `apple` and `resend`, and any other value throws rather
than being guessed at. "At startup" is literal: `src/instrumentation.ts` imports
the module when the Node server starts, so a production server with a `fake`
value refuses to start, while a leftover `SMS_PROVIDER` is ignored. The
server never refuses to start over a missing variable: that would take down
every route, including the ones the live app calls that never push. The
production build checks the variables instead (§8.5), so a production
deployment without the four `APNS_*` variables is never promoted. Where they
are missing anyway (a local `PUSH_PROVIDER=apns`, or a variable removed after
the build), the real push provider does not throw: each send answers
`{ok: false, error: "not_configured"}` before any connection, and `notify()`
records it in the Notice ledger as a failed push while the client's in-app
record still goes out. The Apple revoke answers `not_configured` the same way
(§8.4). A lint rule (`no-restricted-imports` in `eslint.config.mjs`) keeps
`node:http2` out of everything but `src/lib/providers/**` and
`src/lib/push.ts`; the same rules keep `providers/resend`, any `resend`
package and Resend's host (`no-restricted-syntax` on string literals) inside
`src/lib/providers/**`; and `src/lib/noModel.test.ts` fails if any module imports
a model SDK or writes `AiUsage`.

**The clock is the only source of "now".** Rules in `src/lib` take `now` as a
parameter; routes and the cron get it from `clock.now()`. A test (or a
developer) sets the clock to 17:05 the day before a booking, calls the cron, and
sees the reminder, and the booking's `canShowAddress` turn true — without
waiting a day. The dev clock override is guarded
exactly like dev sign-in, and the override is per process (restart
resets it).

Session expiry in `src/lib/apiAuth.ts` (copied from Roughly) also reads
`clock.now()`, on create and on read, so moving the dev clock past a session's
expiry signs it out ([ADR 0044](adrs/0044-clock-is-only-source-of-now.md)).

Precedence: the runtime override (`POST /api/dev/clock`, kept on `globalThis`
so hot reload keeps it), then `DEV_NOW`, then the real time; outside
`devToolsEnabled()` both overrides are ignored. An unparseable `DEV_NOW` throws
rather than silently falling back to the real time. Both `DEV_NOW` and
`POST /api/dev/clock` require an explicit offset or `Z`
(`"2026-12-01T17:05:00-05:00"`; one parser, `clock.parseInstant`): a bare local
time would be read in the dev machine's zone. The route answers `200 {now}`,
`400 {error: "invalid_now"}`, or `404` outside local dev.

**Dev outbox:** an in-memory ring buffer (last 500 entries, on `globalThis` so
it survives hot reload) of every fake push, Apple revoke and email. Read it at
`http://localhost:3000/dev/outbox` (auto-refreshing table) or
`GET /api/dev/outbox` (JSON, for scripts and tests);
`DELETE /api/dev/outbox` clears it. Guarded by `devToolsEnabled()`. The
in-app record is a real `Message` row, so it shows in the client's thread,
not in the outbox. The outbox belongs to the process that sent: a `pnpm tsx`
script calling a fake records in its own outbox, not the dev server's;
`POST /api/dev/notify {to, event, key, data}` runs the real `notify()` inside
the dev server, so a server send shows on `/dev/outbox`.

### 14.6 Links in the Simulator

Universal links need a real HTTPS domain serving the AASA file, which
`localhost` is not. So:

- **Debug builds register the `nailspa://` scheme** (§14.2) and the `Router`
  treats `nailspa://i/<code>` exactly like `https://<domain>/i/<code>`
  (likewise any push route). Test with
  `xcrun simctl openurl booted nailspa://i/DEVINVITE0000000000000`.
- In dev, the invite link `POST /invites` returns is `nailspa://i/<code>`
  (`LINK_BASE` env; production uses `https://<domain>`), so a link shared from
  the Simulator's share sheet opens the app.
- Universal links themselves are tested on a TestFlight build against the real
  domain, plus a unit test of the AASA route's JSON (`/i/*` only, per ADR
  0110) and of `Router` parsing both URL forms, including
  `https://yocandynails.beauty/i/<code>` with Release's link hosts
  (ADR 0118). In the Simulator, `xcrun simctl openurl booted
  https://yocandynails.beauty/i/<code>` opens Safari, not the app: nothing
  has verified the domain for a Debug build.

### 14.7 Cron, locally

```bash
curl -s -H "Authorization: Bearer $CRON_SECRET" http://localhost:3000/api/cron/tick | jq
```

With the dev clock set, this is how reminders, the briefing, the unpaid nudge
and request deadlines are tested. Running it twice proves idempotency: the
second run sends nothing (the outbox and the threads do not grow). A send it re-checks
under an existing `Notice` key is counted `skipped`; a request the first run
already moved is no longer due, so it is not counted at all.

The `noticeRetry` job compares a row's `updatedAt` (the wall clock) with the
tick's `clock.now()`, so moving the dev clock forward past the 5-minute
backoff (or the 10-minute stuck timeout) makes a failed (or stuck) row due
at once. Make a send fail with `FAKE_PUSH_FAILING_TOKEN` or
`FAKE_EMAIL_FAIL=1` (§14.5), move the clock, and tick: the row is resent, or
after its third attempt given up with one `[notices] …` line in the server
log. Walkthrough: [local-testing.md](local-testing.md) §4.

### 14.8 iOS tests

| Target | Runs | Needs backend |
|---|---|---|
| `NailSpaTests` (XCTest) | Pure logic, `APIClient` against a stub `URLProtocol`, `Router` parsing | No — runs in CI |
| `NailSpaUITests` (XCUITest) | One smoke test per flow (below), launched with `-UITestPersona <id> -APIBaseURL <the harness's server>`; signs in through the dev route, no UI taps on Sign in with Apple | Yes — local stack, run by `scripts/ios-test.sh` |

Smoke flows (per ADR 0110): newcomer onboarding (terms → redeem invite →
client home); client books, reschedules and cancels; the address window (dev
clock at 16:59 the day before: no **Show address**; at 17:00: the button and
the address); level-1 creates an invite link;
member answers a vouch; requester sees pending; owner approves a card; owner
marks completed/paid/no-show; client ↔ owner message; removed user sees the
neutral screen; tapping a push routes to the right screen (the test sends the
push with `simctl` from the script before launching); notifications (the ask
after admission, the "Notifications are off" banner and Turn on, this
phone's token registered and removed, system lines as centred notices). The
permission in those tests is the Debug-only stand-in
`-UITestNotifications <authorized|denied|notDetermined>`, with
`-DevDeviceToken <hex>` for the token a Simulator may never get; every other
UI test passes `authorized`, so no system prompt sits over it. Only
`PushRouteUITests/testAllowNotifications` meets iOS's own prompt, and it
fails if the prompt does not show: the script runs it after the other UI
tests and uninstalls the app just before it, so the permission is "not
asked" whatever an earlier run left (#161). Run any other way, it skips.

The invite tests (S6.3) need people who have not been admitted yet, and
Nina, the one newcomer persona, belongs to OnboardingUITests and
RequestPendingUITests. So each invite test makes brand-new people: an Apple
ID token for a random `sub`, signed in the UI-test target with the testkit
key (`.env.local` needs `AUTH_JWKS_OVERRIDE` from `.env.example`), handed to
the app through the Debug-only `-DevAppleIdentityToken`, so the shipping
Sign in with Apple code runs. Each brings Apple's first-authorisation name
(`fullName`, and `-DevAppleFullName` for the app), because the terms can't
be accepted without a name (`409 needs_name`). Each person's account is
deleted when the test ends ([ADR 0109](adrs/0109-ios-invite-code-held-by-appstate-redeemed-after-terms.md)).

`scripts/ios-test.sh [unit|ui [--reset]]`:

1. Unit only: `xcodegen generate`, resolve the first available iPhone
   simulator by UDID (Roughly's method), `xcodebuild test -only-testing:NailSpaTests`.
2. UI ([ADR 0076](adrs/0076-ui-tests-seed-without-reset.md)): starts Docker
   Postgres only if nothing listens on `:5433`; runs `pnpm db:push && pnpm
   db:seed` against `DATABASE_URL` (localhost guard; the idempotent seed puts
   every persona back, so each run starts from the same data), or `pnpm
   db:reset` with `--reset`, which Prisma lets only a person run; starts
   `next dev` with `DEV_AUTH=1` and fakes on `NAILSPA_UI_PORT` (default 3000),
   refusing up front if that port is taken; waits for
   `GET /api/health`; builds once and runs `-only-testing:NailSpaUITests`
   with that URL (the tests pass it as `-APIBaseURL`) in three passes:
   everything but the prompt and the push tap, first, because it also warms
   the simulator (on one created just before the run, iOS shows no prompt
   on the app's first launch); then `PushRouteUITests/testAllowNotifications`
   alone, after `simctl uninstall` has reset the notification permission
   (it must meet the prompt, and taps Allow); then
   `scripts/sim-push.sh` sends a push to
   the same simulator every 4 s while
   `PushRouteUITests/testTappingAPushOpensItsRoute` opens the app as the
   owner and taps the banner of one that arrives while the app is open (a
   failed send fails the run). Taps from the lock screen or Notification
   Center and a cold launch from a tap are not automated
   ([ADR 0082](adrs/0082-router-held-routes-and-push-tap-ui-test.md)); then
   stops the server it started, and only that. `NAILSPA_SIM_UDID` pins the
   simulator when other checkouts share the first iPhone. A UI test that
   does not sign in as a persona launches with `-UITestResetSession`, so it
   never inherits the previous test's Keychain session.

CI (`ios.yml`) runs `unit` only: GitHub's macOS runners have no Docker for the
local Postgres. The UI smoke run is part of the Definition of Done for any
change to an iOS flow or an API it calls (AGENTS.md).

### 14.9 What keeps production untouched

- Dev routes: 404 unless `NODE_ENV !== 'production'` **and** `DEV_AUTH=1`;
  tested.
- Fake providers: refused at startup in production; tested.
- Seed/reset: refuse a non-localhost `DATABASE_URL`.
- iOS: persona picker, dev API calls, ATS exception and `nailspa://` scheme
  exist in Debug only; CI checks the Release build for all of them.
- No dev table in the schema: the outbox is in memory, the clock is in memory.
