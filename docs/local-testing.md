# Testing everything locally

Every flow in Nail Spa runs on one Mac: the iPhone Simulator talking to a local
server, with fake text, push, AI and sign-in providers. You do not need Twilio,
APNs, Apple, Google or Anthropic credentials, and nothing here can touch
production. Why it is built this way: [architecture.md §14](architecture.md#14-local-development-and-testing).

Use it for day-to-day work, and to reproduce a bug before shipping a fix.

## 1. Start the stack

```bash
cp .env.example .env.local        # once; the dev defaults below are already in it
docker compose up -d              # Postgres on localhost:5433
pnpm install
pnpm db:reset                     # schema + seed (refuses anything but localhost)
pnpm dev                          # http://localhost:3000
```

The dev-only lines in `.env.local`:

```bash
DEV_AUTH=1                 # enables /api/dev/* and /dev/* (never works in a production build)
CRON_SECRET=dev-cron-secret
IDENTITY_HMAC_KEY=dev-only-identity-key
AUTH_SECRET=dev-only-auth-secret
LINK_BASE=nailspa://       # links in texts open the Simulator app
# SMS_PROVIDER / PUSH_PROVIDER / LLM_PROVIDER default to "fake" outside production.
# SIM_PUSH=1               # also deliver fake pushes to the booted Simulator
# DEV_NOW=2026-12-01T17:05:00-05:00   # start with the clock set
```

`pnpm db:reset` prints the personas and the dev invite link. Re-run it whenever
you want the data back to a known state. Stop Postgres with
`docker compose stop db` (not by quitting Docker Desktop — that can leave its VM
dead and `open -a Docker` then silently does nothing).

## 2. Run the app in the Simulator

```bash
cd ios && xcodegen generate && open NailSpa.xcodeproj
```

Run the **NailSpa** scheme (Debug) on any iPhone simulator. Debug builds talk to
`http://localhost:3000`; to point elsewhere, add the launch argument
`-APIBaseURL http://<host>:3000` in the scheme.

The sign-in screen shows Apple and Google as usual and, in Debug only, a
**Developer: sign in as…** list. Pick a persona:

| Persona | Lands on |
|---|---|
| Yoyo (owner) | Owner mode: Today, Requests, Clients, Messages, Settings |
| Kara (level 1) | Client mode, can invite; has a booking tomorrow and a vouch question |
| Mia (level 2) | Client mode, no invite button; two no-shows (booking paused) |
| Priya (requester) | "Your request is with Yoyo" |
| Nina (newcomer) | Phone step — the start of onboarding |
| Rae (removed) | The neutral "can't join" screen |
| Demo (App Review) | Client mode; bookings don't hold the day |

Switch persona from Account → Developer → Sign out and choose again. The website
has the same list at `http://localhost:3000/dev`.

## 3. Exercise each flow

**Onboarding with an invite** (as Nina)

1. Sign in as Nina. Enter any name and her number `+1 555 555 0104`.
2. The code is always **`000000`** with the fake provider (it is also in the outbox).
3. Accept the terms.
4. Open the seeded invite: `xcrun simctl openurl booted nailspa://i/DEVINVITE0000000000000`
   — she is admitted at depth 2, invited by Kara.

**Request to join** (sign in as Nina after a reset, or use `/dev` on the web)

Enter the phrase `babycakes` and two names ("Kara Lee", "Jen S."). The answer is
"request received" whatever you type — that is the no-enumeration rule. With a
wrong phrase, nothing reaches Kara or Yoyo (check the outbox), and the request
declines itself at the deadline (move the clock, §4).

**Vouching** — as Kara: the vouch card for Priya is in Home. Answer Yes. As Yoyo,
the card moves to Requests once both answered or the deadline passes.

**Approve / decline** — as Yoyo: Requests → card → Approve. Sign in as Priya:
she is now a client.

**Booking** — as Kara: Book → a day → a time → a service → Confirm. Try to take
the day Kara already holds as Mia: you get "That day is taken" (the database
unique index, not the UI). Change and cancel from My booking. The 90-minute
service offers no start after 12:30.

**Owner calendar** — as Yoyo: mark yesterday's booking Completed, Paid,
No-show. Close a day in Settings → Days off; a day with a booking refuses until
you cancel it.

**Messages** — as Kara send a message; as Yoyo reply. Both sides update on open
(and on push, §5).

**Removal** — as Yoyo: Clients → Mia → Remove. Mia's bookings are cancelled, her
sessions end, and signing in as Mia shows the removed screen.

**Account deletion** — as any client: Account → Delete account.

## 4. Time travel and cron jobs

Scheduled work runs from one route. Call it like Vercel Cron does:

```bash
curl -s -H "Authorization: Bearer dev-cron-secret" http://localhost:3000/api/cron/tick | jq
```

Move the clock to make a job due, then tick:

```bash
# 17:05 studio time the day before Kara's booking: day-before reminder
curl -s -X POST localhost:3000/api/dev/clock -H 'content-type: application/json' \
  -d '{"now":"<tomorrow-minus-one>T17:05:00-05:00"}'
curl -s -H "Authorization: Bearer dev-cron-secret" localhost:3000/api/cron/tick | jq
# Run it again: every send reports "skipped" — that's idempotency.
curl -s -X POST localhost:3000/api/dev/clock -d '{"reset":true}' -H 'content-type: application/json'
```

| To test | Set the clock to (studio time) |
|---|---|
| Day-before reminder (with address) | ≥ 17:00 the day before a `BOOKED` booking |
| Owner evening briefing | ≥ 19:00 |
| Unpaid nudge | ≥ 15:00 on a day with a completed, unpaid booking |
| Request deadline | after Priya's `deadlineAt` (seed: 47 h after seeding) |

The clock also drives booking rules (window, notice, "today"), so you can test
"28 days ahead" or "12 hours' notice" the same way.

## 5. Texts and pushes

Every fake text, push and code lands in the **outbox**:

- `http://localhost:3000/dev/outbox` — a live table.
- `curl -s 'localhost:3000/api/dev/outbox?to=%2B15555550101' | jq` — JSON.

To see pushes **in the Simulator**, including what a tap opens:

- Start the server with `SIM_PUSH=1`; each fake push is also sent with
  `xcrun simctl push booted dev.myhumblecoder.nailspa <payload>`. Allow
  notifications in the app first.
- Or send one by hand: `scripts/sim-push.sh /owner/requests/<id> "New request" "Priya Shah wants to join"`
  writes a payload with the `route` key and pushes it.

Tap the banner: the app should open that screen. That is the notification-routing
check Roughly never had.

## 6. Automated tests

```bash
pnpm lint && pnpm build && pnpm typecheck && pnpm exec vitest run   # server
scripts/ios-test.sh unit     # XCTest, no server needed (what CI runs)
scripts/ios-test.sh ui       # resets + seeds the DB, starts pnpm dev with fakes,
                             # runs the XCUITest smoke flows, stops the server
```

Both iOS modes use the first available iPhone simulator, so they work on any
runtime. UI tests sign in through the dev route with
`-UITestPersona <id>`, never through Apple or Google.

## 7. Real providers, one at a time

Each fake can be swapped for the real thing locally to check an integration:
`SMS_PROVIDER=twilio` (with Twilio test or real credentials and **your own**
number — the seeded `555-01xx` numbers are fictional), `LLM_PROVIDER=anthropic`
with `ANTHROPIC_API_KEY`, real Apple/Google sign-in with the Debug client IDs.
Real push needs a physical device. Universal links (`https://…/i/…`) need the
real domain, so they are checked on TestFlight; locally `nailspa://` stands in.

## Why this exists

Roughly's app always talks to production, so phone testing against a local
server was impossible without a code change, and one onboarding bug took three
releases of guessing from production logs. Here the whole loop is local from the
first commit. A fix that depends on a real provider's behaviour (Twilio's error
codes, APNs's answers, the model's wording) can only be proven against that
provider — say so in the PR rather than implying a local run settled it.
