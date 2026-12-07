# Testing everything locally

Every flow in Nail Spa runs on one Mac: the iPhone Simulator talking to a local
server, with fake push and sign-in providers. Nothing is ever texted
([ADR 0110](adrs/0110-iphone-only-apple-sign-in-no-phone-no-sms.md)): every
notice is a push plus a line in the client's thread. You do not need APNs or
Apple credentials, and nothing here can touch production. There is no
AI provider at all ([ADR 0111](adrs/0111-deterministic-only-no-ai.md)). Why it is built this way: [architecture.md §14](architecture.md#14-local-development-and-testing).

Use it for day-to-day work, and to reproduce a bug before shipping a fix.

## 1. Start the stack

```bash
cp .env.example .env.local        # once; the dev defaults below are already in it
docker compose up -d              # Postgres on localhost:5433
pnpm install
pnpm db:reset                     # schema + seed (refuses anything but localhost)
pnpm dev                          # http://localhost:3000
```

Run from an AI agent (Claude Code), `pnpm db:reset` stops at Prisma's own
check: `db push --force-reset` refuses unless a person consents, even against
localhost. That check is Prisma's, not ours; an agent asks you rather than
setting `PRISMA_USER_CONSENT_FOR_DANGEROUS_AI_ACTION` itself, and
`.claude/hooks/guard-bash.mjs` denies any agent command that names it.

`pnpm db:seed` on its own (no schema reset) also puts the personas, their
bookings, invites, requests, messages and notes, the menu, settings and closed
days back to the seeded state, so an agent can use it where `db:reset` needs
you. `DEV_NOW=… pnpm db:seed` seeds relative to that instant instead of now.
If a booking by someone else (a real sign-in) holds a day the seed needs, it
stops, names the booking and date, and changes nothing: cancel or delete that
booking and seed again.

**Agents in parallel:** each agent uses its own database in the same container
so re-seeds never collide (`AGENTS.md` › Definition of done):

```bash
docker exec nail-spa-db-1 createdb -U postgres nail_spa_s92     # once per worktree
# .env.local: DATABASE_URL="postgresql://postgres:postgres@localhost:5433/nail_spa_s92?schema=public"
pnpm db:push && pnpm db:seed
docker exec nail-spa-db-1 dropdb -U postgres nail_spa_s92       # when done
```

Seeded service ids: `svc_gel` (Gel manicure, 60 min), `svc_polish` (Classic
manicure, 45), `svc_pedicure` (Spa pedicure, 60), `svc_fullset` (Gel full set,
90). The closed Sunday is the first one on or after today+6, plus Monday to
Wednesday the week after, so `<+3>` and `<+5>` are always open.

The dev-only lines in `.env.local`:

```bash
DEV_AUTH=1                 # enables /api/dev/* and /dev/* (never works in a production build)
CRON_SECRET=dev-cron-secret
IDENTITY_HMAC_KEY=dev-only-identity-key
AUTH_SECRET=dev-only-auth-secret
AUTH_JWKS_OVERRIDE='{"keys":[…]}'  # testkit key set: native sign-in accepts test tokens (ADR 0080)
LINK_BASE=nailspa://       # invite links open the Simulator app
# PUSH_PROVIDER / APPLE_REVOKE_PROVIDER default to "fake" outside production;
# leave them unset (see below).
# SIM_PUSH=1               # also deliver fake pushes to the booted Simulator
# DEV_NOW=2026-12-01T17:05:00-05:00   # start with the clock set
```

Leave `PUSH_PROVIDER` and `APPLE_REVOKE_PROVIDER` unset in `.env.local`.
There are no `TWILIO_*` or `SMS_PROVIDER` variables (ADR 0110); a leftover
`SMS_PROVIDER` is ignored.
`pnpm dev` already picks the fakes, while `pnpm build` and `next start` run with
`NODE_ENV=production`, where a `fake` selector is refused: once routes import
the providers, `next build` fails on it, and `next start` refuses to boot.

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

The sign-in screen shows Sign in with Apple (the only sign-in, ADR 0110) and,
in Debug only, a **Developer: sign in as…** list. Pick a persona:

| Persona | Lands on |
|---|---|
| Yoyo (owner) | Owner mode: Today, Calendar, People (Clients \| Requests), Messages, Settings |
| Kara (level 1) | Client mode (Visit, Messages, Invite, Account); one upcoming visit tomorrow, one past visit, and a vouch question |
| Mia (level 2) | Client mode (Visit, Messages, Account; no Invite tab); two no-shows (booking paused) |
| Priya (requester) | "Thanks, Priya." — the request-sent screen |
| Nina (newcomer) | The terms — the start of onboarding (there is no phone step, ADR 0110) |
| Rae (removed) | The neutral screen: "Thanks for your interest in Yoyo's. She isn't able to take new clients right now." |
| Demo (App Review) | Client mode; bookings don't hold the day; depth 2, so no Invite tab (a reviewer could otherwise make a link that admits anyone) |

Rae is blocked by email (`rae@example.com`) and Apple `sub`
`dev-apple-sub-rae` (also an apple `Account` row on her user). Sign a token for
that sub with `src/lib/identity.testkit.ts` and `curl`
`POST /api/v1/auth/apple` (below): you get `me.stage` `"removed"`. Blocking
covers only the email and Apple `sub` (ADR 0110): there is no phone block row,
and a re-seed deletes the old `blk_rae_phone` row an earlier seed wrote.

No persona has a phone number (a re-seed clears the one an older seed gave
Kara), and Yoyo's People › Clients search matches names only. A client notice
is a push to each of their devices plus a system line in their thread with
Yoyo (§5); only Yoyo has a seeded device.

**Native sign-in with test tokens** (no Apple account needed, ADR 0080).
`.env.example` already carries `AUTH_JWKS_OVERRIDE`, the testkit's public key
set, which the server reads only while dev tools are on, and
`AUTH_APPLE_BUNDLE_ID`, the audience the testkit signs for. Sign in with Apple
is the only sign-in: there is no Google route, and a token with any other
issuer is `401 {"error":"invalid_token"}` (ADR 0110).

```bash
kit() { pnpm exec tsx --env-file=.env.local src/lib/identity.testkit.ts "$@"; }
# A new person: 200 {token, expires, me} with me.stage "needs_terms" and me.name "Nina Park"
curl -s localhost:3000/api/v1/auth/apple -H 'content-type: application/json' \
  -d "{\"identityToken\":\"$(kit apple 001.newcomer)\",\"fullName\":\"Nina Park\"}"
# Rae (blocked and removed): 200, me.stage "removed"
curl -s localhost:3000/api/v1/auth/apple -H 'content-type: application/json' \
  -d "{\"identityToken\":\"$(kit apple dev-apple-sub-rae)\"}"
```

A blocked `sub` with no account gets the same `200` and `"removed"`, with a
token that authenticates nothing (ADR 0078). Sign-in is limited to 30 attempts
an hour per IP (`signin:ip:<ip>`; without `x-forwarded-for` every local call
shares `signin:ip:unknown`); the 31st is `429 {"error":"too_many_attempts"}`.
Clear it with `DELETE FROM "RateLimit"` in your database, or move the dev clock
an hour on.

**The app's Sign in with Apple with a test token.** Apple's sheet needs an
Apple ID and a signed build, so in the Simulator a Debug launch argument
stands in for it: `-DevAppleIdentityToken <jwt>` (and, to play a first
authorization, `-DevAppleFullName "Nina Park"`). Everything after the sheet is
the shipping code: the `POST /api/v1/auth/apple` body, the answer's stage on
screen (ADR 0078) and the in-memory authorization code. The tokens expire in
10 minutes.

```bash
xcrun simctl launch --terminate-running-process booted dev.myhumblecoder.nailspa \
  -DevAppleIdentityToken "$(kit apple 001.newcomer)" -DevAppleFullName "Nina Park"
# Rae: lands on the neutral removed screen
xcrun simctl launch --terminate-running-process booted dev.myhumblecoder.nailspa \
  -DevAppleIdentityToken "$(kit apple dev-apple-sub-rae)"
```

Add `-APIBaseURL http://localhost:<port>` when your server is not on 3000.

**A name when Apple sent none.** A first sign-in without `fullName` has
`me.name` `null`; the terms screen asks for it and saves it with
`PATCH /api/v1/me` before accepting (ADR 0110). With `curl` (token `$T` from a
sign-in or `POST /api/dev/signin`):

```bash
curl -s localhost:3000/api/v1/auth/apple -H 'content-type: application/json' \
  -d "{\"identityToken\":\"$(kit apple 001.noname)\"}"                 # me.name null, me.stage "needs_terms"
curl -s localhost:3000/api/v1/terms/accept -H 'content-type: application/json' \
  -H "authorization: Bearer $T" -d '{"version":1}'                       # 409 {"error":"needs_name"}
curl -s -X PATCH localhost:3000/api/v1/me -H 'content-type: application/json' \
  -H "authorization: Bearer $T" -d '{"name":"Lee Wong"}'                 # me.name "Lee Wong", still "needs_terms"
curl -s localhost:3000/api/v1/terms/accept -H 'content-type: application/json' \
  -H "authorization: Bearer $T" -d '{"version":1}'                       # me.stage "needs_door"
```

**The owner bootstrap.** The seed makes Yoyo the owner directly, so locally
`OWNER_EMAIL` and `OWNER_APPLE_SUB` are inert and can stay empty. On a fresh
database with no owner, the first Apple sign-in whose verified email equals
`OWNER_EMAIL` (or whose `sub` equals `OWNER_APPLE_SUB`) comes back as
`role "OWNER"`; any later match is an ordinary newcomer (architecture §2.4).
`src/lib/signIn.db.test.ts` runs both, and two racing first sign-ins, on your
database.

Switch persona from Account → Developer → Sign out (owner: Settings → Developer) and choose again. The website
has the same list at `http://localhost:3000/dev`.

## 3. Exercise each flow

**Onboarding with an invite** (as Nina)

1. Sign in as Nina. She starts at the terms (no phone step, ADR 0110).
2. Accept the terms.
3. Open the seeded invite: `xcrun simctl openurl booted nailspa://i/DEVINVITE0000000000000`
   — she is admitted at depth 2, invited by Kara.
4. Yoyo gets one push, "New member: Nina, via Kara", routed to `/owner/today`:
   it is on `/dev/outbox` under her dev device `dev-owner-device`.

An invite is a single-use link bound to nothing but its code (ADR 0110): it
is not tied to a number, so **whoever redeems it first gets in**, any persona
or new account past the terms, not only the person it was
made for. The seeded `DEVINVITE…` link works for anyone once per seed; re-seed
to use it again. A second person opening a used link, the seeded expired one,
a revoked one, a made-up code, or one from an inviter who has since been
removed all get the same message: "This invite link isn't working. Ask your
friend to send you a new one." Redeeming needs only the current terms
(`409 needs_terms` before them).

As Kara, making an invite takes only a name (`POST /api/v1/invites`
`{"name":"Lee Wong"}` → `201 {invite, link}`). The app shares the link from
the share sheet; the server sends nothing, so nothing appears in the outbox.
A `phone` in the body is ignored.

**The App Review demo invite** (ADR 0110, Q10; architecture §5.3, §10.6).
`pnpm demo:invite` is the owner's script for production; it refuses a local
database unless you pass `--allow-local`. Locally:

```bash
pnpm demo:invite --allow-local      # prints "Demo invite code: <code>" and its nailspa:// link
pnpm demo:invite --allow-local      # again: a new code; the old one now answers like any dead link
```

Redeem it as a brand-new Apple test identity (the `kit` helper from §2; your
server's port):

```bash
SI=$(curl -s localhost:3000/api/v1/auth/apple -H 'content-type: application/json' \
  -d "{\"identityToken\":\"$(kit apple 001.reviewer)\",\"fullName\":\"Avery Reviewer\"}")
T=$(echo "$SI" | jq -r .token)
curl -s localhost:3000/api/v1/terms/accept -H 'content-type: application/json' \
  -H "authorization: Bearer $T" -d '{"version":1}'
curl -s localhost:3000/api/v1/invites/redeem -H 'content-type: application/json' \
  -H "authorization: Bearer $T" -d '{"code":"<code>"}'   # stage "active", me.isDemo true, canInvite false
```

Or in the Simulator: launch with `-DevAppleIdentityToken "$(kit apple
001.reviewer)"`, accept the terms, then `xcrun simctl openurl booted
nailspa://i/<code>`. Nothing reaches Yoyo: `/dev/outbox` has no "New
member" push. Book a visit as the reviewer: it holds no day, stays off
Yoyo's calendar, has `canShowAddress` true at once, and
`GET /api/v1/bookings/<id>/address` answers the sample "1 Sample Street,
Springfield", never Yoyo's address. A second identity can redeem the same
code. `pnpm demo:invite --allow-local --revoke` closes it; add
`--end-sessions` to also delete every demo account's sessions and device
tokens (the reviewer's next request answers `401`; Kara, Yoyo and every other
member stay signed in).

For a leaked code, `--remove-demo-accounts` (with `--revoke`; ADR 0115)
removes every demo account, the seeded `persona_demo` included, and blocks
its Apple ID. The local run uses `.env.local`'s `IDENTITY_HMAC_KEY`; against
production it refuses unless the key is in the environment it was started
with.

A re-seed does not clear the block list, so try this with a throwaway
identity, `001.leaker`, never `001.reviewer`: once blocked, an identity stays
blocked on this database until `pnpm db:reset`, and the walkthrough above
would stop working. Make a fresh code and redeem it as `001.leaker` the same
way as above (`T` is its token), then:

```bash
pnpm demo:invite --allow-local --revoke --remove-demo-accounts
# Removed 2 demo account(s) and cancelled N upcoming demo visit(s); ended … session(s) …
# Run the same command once more: a redeem that raced the run is removed, and it reports 0.
curl -s localhost:3000/api/v1/me -H "authorization: Bearer $T" -w ' %{http_code}\n'   # 401: signed out
SI=$(curl -s localhost:3000/api/v1/auth/apple -H 'content-type: application/json' \
  -d "{\"identityToken\":\"$(kit apple 001.leaker)\"}")
echo "$SI" | jq .me.stage                                                     # "removed", like anyone removed
```

A report from `001.leaker` before that is in `/dev/outbox` as one email
marked "(App Review demo account)", and no push. Kara and Yoyo stay signed
in. A later `pnpm demo:invite --allow-local` lifts no block: `001.leaker`
still lands on the removed screen, and a different identity can redeem the
new code. `pnpm db:seed` brings `persona_demo` back. A re-seed deletes
Yoyo's invites, the demo one with them; it does not clear the block list.

**Request to join** (sign in as Nina after a reset, or use `/dev` on the web)

Enter the phrase `babycakes` and two names ("Kara Lee", "Jen S."). The answer is
"request received" whatever you type — that is the no-enumeration rule. With a
wrong phrase, nothing reaches Kara or Yoyo (check the outbox), and the request
declines itself at the deadline (move the clock, §4). Submitting over the rate
limit still says "request received": there is no visible lockout.

**Vouching** — as Kara: the vouch card for Priya is at the top of the Visit tab.
Answer Yes. As Yoyo, the card appears in People › Requests once both answered or
the deadline passes. Its summary is the fixed template over the card's facts
(ux-design §6.4); the seeded Jamie card reads `Jamie Ortiz named 2 people; 1
confirmed. Kara Lee said yes: "Gym friend, lovely." Mia Chen didn't answer by
the deadline.`

**Approve / decline** — as Yoyo: People › Requests → card → Approve. Sign in as
Priya: she is now a level-2 client, and her client detail (as Yoyo) shows "via
request (confirmed by Kara Lee)".

The same with `curl` (S7.4 API; `signin` as in the booking block below):

```bash
H="authorization: Bearer $(signin persona_owner)"
curl -s localhost:3000/api/v1/owner/requests -H "$H" | jq                  # the seeded WITH_OWNER card (Jamie)
curl -s "localhost:3000/api/v1/owner/requests?status=confirming" -H "$H" | jq  # Priya, read-only
curl -s -X POST localhost:3000/api/v1/owner/requests/req_priya/decision -H "$H" \
  -H 'content-type: application/json' -d '{"decision":"approve"}'          # 200 even before Kara answers (ADR 0119)
# Or let Kara vouch first: POST /api/v1/confirmations/conf_priya_kara {"answer":"YES"}; then approve → 200,
# Priya's /me stage is "active". She has no device, so the welcome notice
# (request-approved:req_priya) is only its line in her thread: GET /api/v1/messages as
# Priya shows "Welcome! You can book your first visit now." with "system": true.
```

**Withdraw and send again** (ADR 0119) — as Nina at `needs_door`, send a
request naming people who aren't members, then take it back and send a
corrected one:

```bash
N="authorization: Bearer $(signin persona_newcomer)"
curl -s -X POST localhost:3000/api/v1/terms/accept -H "$N" -H 'content-type: application/json' -d '{"version":1}' | jq .stage
curl -s -X POST localhost:3000/api/v1/join-request -H "$N" -H 'content-type: application/json' \
  -d '{"phrase":"babycakes","name":"Nina Park","knownMembers":["Zed Quorn","Bix Talloway"]}'   # 202 request_pending
curl -s localhost:3000/api/v1/me -H "$N" | jq .canWithdrawRequest                          # true
curl -s -X DELETE localhost:3000/api/v1/join-request -H "$N"                                # {"stage":"needs_door"}
curl -s -X POST localhost:3000/api/v1/join-request -H "$N" -H 'content-type: application/json' \
  -d '{"phrase":"babycakes","name":"Nina Park","knownMembers":["Kara Lee","Mia Chen"]}'     # 202; Kara and Mia asked (outbox)
```

A wrong phrase withdraws with the same answer. After the third request the
withdraw is `409 request_limit` and `canWithdrawRequest` is false. As Yoyo, the
Confirming list's cards carry `canDecide: true`: decline one early and Kara's
vouch card for it disappears.

**Booking** — Kara already has her one upcoming visit (one at a time), so
either Change it from Visit, or cancel it and book again (`pnpm db:reset`
restores the seeded visit the reminder test needs): Book a visit → a day → a time → a service → Book.
Today is never offered; the calendar starts tomorrow, and every day shows as
bookable, closed or taken (never by whom). Try to take a day another client
holds — as Mia after Yoyo clears her pause (Mia is paused in the seed, so she
otherwise gets "Booking is paused"): you get "That day's taken" (the database
unique index, not the UI). Change and cancel from Visit. The 90-minute service is disabled for any
start after 12:30.

**Owner calendar** — as Yoyo: mark a past booking Completed, Paid,
No-show (Calendar, or Today's "Needs you"). Close a day in Calendar or Settings ›
Days off; a day with a booking refuses until you cancel it. Clear Mia's pause
from People › Clients › Mia: her no-show count resets to 0.

The same with `curl` (S9.3 API):

```bash
signin() { curl -s -X POST localhost:3000/api/dev/signin -H 'content-type: application/json' -d "{\"persona\":\"$1\"}" | jq -r .token; }
OWNER=$(signin persona_owner); KARA=$(signin persona_l1)
H="authorization: Bearer $OWNER"
curl -s "localhost:3000/api/v1/owner/today" -H "$H" | jq            # date, booking, needsYou.unpaid
curl -s "localhost:3000/api/v1/owner/calendar?from=$(date +%F)&to=$(date -v+28d +%F)" -H "$H" | jq '.days[] | select(.booking or .closed)'
curl -s -X PATCH localhost:3000/api/v1/owner/bookings/bk_mia_last_week -H "$H" \
  -H 'content-type: application/json' -d '{"action":"paid"}' | jq          # paidAt set; "unpaid" clears it
curl -s -X PUT localhost:3000/api/v1/owner/closed-days/$(date -v+1d +%F) -H "$H"   # 409 day_has_booking (Kara)
curl -s -X PATCH localhost:3000/api/v1/owner/bookings/bk_kara_tomorrow -H "$H" \
  -H 'content-type: application/json' -d '{"action":"cancel"}'               # Kara gets "Yoyo has had to cancel"
curl -s "localhost:3000/api/v1/owner/today" -H "authorization: Bearer $KARA"   # 403 forbidden
```

`no_show` and `complete` need a visit whose start time has passed: book one as a
client, then move the dev clock to that day. The miss that reaches
`noShowLimit` (2) pauses the client and sends "we missed you" (a push, and a
line in their thread); repeating an
action a visit already has is a no-op, so a double tap never counts twice.
`{"action":"complete"}` on that no-show undoes it: the count drops by one, the
pause lifts, and the client gets no notice.

**Messages** — as Kara send a message; as Yoyo reply. Both sides update on open
(and on push, §5). Each client notice also leaves a system line in the thread
(`"system": true` in `GET /api/v1/messages` and in Yoyo's thread); those lines
never count as unread. Yoyo's inbox lists every thread with any line (it is
her way in); its preview is the latest line a person wrote, or the latest
system line when there is none.

**Clients** — as Yoyo: People › Clients lists every client (search by name,
sort by name or last visit; removed clients in a collapsed "Removed"
section, the demo account never). Mia's detail shows "Booking paused" with
**Clear** (re-seed to pause her again); add, edit or delete a private note on
Kara; **Message** opens the client's thread; "+" opens the Invite screen.

**Removal** — as Yoyo: People › Clients → Mia → Remove client. The sheet lists
what happens; **Remove and block** cancels Mia's bookings, ends her
sessions, and moves her under Removed; signing in as Mia shows the removed
screen. The block list gains her email and any Apple `sub`, never a phone
(ADR 0110). A re-seed puts Mia back and lifts her blocks.

**Account deletion** — as any client: Account → Delete account. With `curl`,
as Kara:

```bash
TOKEN=$(curl -s -X POST localhost:3000/api/dev/signin -H 'content-type: application/json' \
  -d '{"persona":"persona_l1"}' | jq -r .token)
curl -s -X DELETE localhost:3000/api/v1/me -H "Authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' -d '{"confirm":"DELETE","appleAuthorizationCode":"x"}'
# {"ok":true}. Her token is dead (GET /api/v1/me → 401); her tomorrow visit is
# CANCELLED by SYSTEM and the day free; Yoyo's "Cancelled" push is in the outbox.
```

The Apple revoke happens only for someone with an Apple sign-in (seeded
personas have none: sign a new person in with a testkit Apple token, as in
"Native sign-in with test tokens" above, and delete that account). The fake records a `revoke` entry in the outbox; the
code `fail` makes it fail instead, and the code `other-apple-id` stands for a
code from a different Apple ID than the account's (`sub_mismatch`, nothing
revoked; #175). Either way the outcome is the `Notice` row
`apple-revoke:<userId>`. Yoyo gets `400 owner_cannot_delete`. Re-seed to bring
Kara back; until then `/api/dev/signin` answers 404 for her persona.

**The website** (ADR 0110: `/`, the legal pages, `/i/<code>` and the AASA
file, nothing else)

```bash
open http://localhost:3000/                                   # App Store landing
open http://localhost:3000/i/DEVINVITE0000000000000           # "Kara invited you to book with Yoyo." + badge
open http://localhost:3000/i/DEVEXPIRED000000000000           # the one neutral message
open http://localhost:3000/i/not-a-real-code                  # the same neutral message
curl -si localhost:3000/m/anything | head -1                  # 404: there is no /m/ page
curl -si localhost:3000/.well-known/apple-app-site-association | head -1   # 404 while APNS_TEAM_ID is unset
```

The AASA file needs a team ID; with `APNS_TEAM_ID` blank (the default
locally) the route answers `404` rather than a file naming the wrong app.
To see the file, start the server with a made-up ten-character ID:
`APNS_TEAM_ID=ABCDE12345 pnpm dev`, then the same `curl` returns
`{"applinks":{"details":[{"appIDs":["ABCDE12345.dev.myhumblecoder.nailspa"],"components":[{"/":"/i/*",…}]}]}}`.
Universal links themselves only work on a real domain (architecture §14.6).

**Reporting a message** (App Store guideline 1.2, architecture §8.6, ADR 0113, ADR 0115)

A client can report Yoyo's messages in her own thread; Yoyo can report any
client's message. Your own message, a system line, a message in someone
else's thread and a made-up id all get the same `404`. The seeded threads:
`msg_kara_1`/`_3` are Kara's, `msg_kara_2`/`_4` Yoyo's to Kara; `msg_mia_1`/`_3`
are Yoyo's to Mia, `msg_mia_2` Mia's.

```bash
signin() { curl -s -X POST localhost:3000/api/dev/signin -H 'content-type: application/json' -d "{\"persona\":\"$1\"}" | jq -r .token; }
K="authorization: Bearer $(signin persona_l1)"; Y="authorization: Bearer $(signin persona_owner)"
report() { curl -s -w ' %{http_code}\n' -X POST localhost:3000/api/v1/reports -H "$1" -H 'content-type: application/json' -d "$2"; }
report "$K" '{"messageId":"msg_kara_2","reason":"offensive"}'  # {"ok":true} 200; the developer's email is in the outbox, and no push
report "$K" '{"messageId":"msg_kara_2"}'                       # {"ok":true} 200 again; no second row or email
report "$K" '{"messageId":"msg_kara_1"}'                       # {"error":"not_found"} 404 (her own)
report "$K" '{"messageId":"msg_mia_1"}'                        # the same 404 (Mia's thread)
report "$K" '{"messageId":"msg_nope"}'                         # the same 404 (no such message)
report "$K" '{"messageId":"msg_kara_2","reason":"rude"}'       # 400 invalid_report: reason is offensive|harassment|spam|other
report "$Y" '{"messageId":"msg_mia_2","reason":"harassment"}'  # {"ok":true} 200: recorded, nobody pushed
report "$Y" '{"messageId":"msg_mia_1"}'                        # 404 (her own)
curl -s 'localhost:3000/api/dev/outbox?to=dev-owner-device' | jq '.entries | length'
# → 0: Yoyo is not pushed about a client's report (ADR 0115)
curl -s 'localhost:3000/api/dev/outbox?to=myhumblecoder@gmail.com' | jq -r '.entries[] | select(.kind == "email") | .key, .body'
# → one entry, key report-email:<reportId>: "Yo Candy Nails: a client reported a message (report <id>)", then
#   Report, Message, "Reporter: client, Kara", Reason, Time (studio time and UTC), "Thread: /owner/threads/persona_l1".
#   Never the message text. Yoyo's own report adds no email.
```

Kara's report goes to the developer by email only, at `SUPPORT_EMAIL`
(`src/lib/contact.ts`, ADR 0114, ADR 0115); Yoyo is not pushed. The demo
account's report is emailed too, with "(App Review demo account)" in the
subject and the first line. Locally the fake email provider sends
nothing: the email is an outbox entry of kind `email` to that address, and
its `Notice` is `report-email:<reportId>` (channel `email`). The key is the
report row's, so after a re-seed a new report emails again. Never set
`EMAIL_PROVIDER=resend` locally: that would send a real email.

The rows in `ContentReport` (`pnpm exec prisma studio`) are the lasting
record, and what the developer reads in production (architecture §8.6). The
server log also shows one `[reports] content report <id> on message <id> by
client|owner` line per new report (ids only, no text or names), but logs
expire.
More than 20 reports in a day from one person answer `429 too_many_reports`,
whatever the message. A re-seed deletes the personas' messages, and with
them their reports.
Blocking an abusive client is removal (client detail › **Remove client**).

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
# The key is reminder:<bookingId>:<date>, so a visit moved to another date
# after its reminder is reminded again the evening before the new date.
curl -s -X POST localhost:3000/api/dev/clock -d '{"reset":true}' -H 'content-type: application/json'
```

| To test | Set the clock to (studio time) |
|---|---|
| Day-before reminder (push and thread line, both "The address is in the app.", never the address) | ≥ 17:00 the day before a `BOOKED` booking |
| Address window (`canShowAddress`, `GET /api/v1/bookings/<id>/address`) | 17:00 the day before a `BOOKED` booking until 23:59 on its day (walkthrough below; the demo persona is exempt) |
| Owner evening briefing | ≥ 19:00 the evening before (push "Tomorrow" in the outbox; then `GET /api/v1/owner/briefing?date=<tomorrow>` as Yoyo shows the template summary (ux-design §6.4) and her notes verbatim) |
| Unpaid nudge (owner push only; nothing if Yoyo has no device) | ≥ 18:00 on a day with a completed, unpaid booking, or one still `BOOKED` past its end (e.g. Kara's day, 18:05) |
| Request deadline | after Priya's `deadlineAt` (seed: 47 h after seeding): she goes to Yoyo's Requests and Yoyo gets "New request" |
| Lost member ask | any time before Priya's deadline: the seed sends no ask, so the first tick sends Kara's ask (push "Does Priya Shah know you? Tap to answer."; she has no device, so it is `skipped` until she has one, and her Visit card is the record) |

**The address window** (ADR 0110). The seed gives Yoyo an address and Kara a
visit "tomorrow" (`bk_kara_tomorrow`), counted from the clock when you seeded.
So the walkthrough reads the visit's date from the API instead of assuming it.
Mia has no booking of Kara's, so asking for Kara's id as Mia is refused exactly
as an unknown id is:

```bash
signin() { curl -s -X POST localhost:3000/api/dev/signin -H 'content-type: application/json' -d "{\"persona\":\"$1\"}" | jq -r .token; }
KARA=$(signin persona_l1); MIA=$(signin persona_l2)
clock() { curl -s -X POST localhost:3000/api/dev/clock -H 'content-type: application/json' -d "{\"now\":\"$1\"}"; }
addr() { curl -s -i localhost:3000/api/v1/bookings/bk_kara_tomorrow/address -H "authorization: Bearer $1"; }

VISIT=$(curl -s localhost:3000/api/v1/bookings -H "authorization: Bearer $KARA" \
  | jq -r '.upcoming[] | select(.id == "bk_kara_tomorrow") | .date')
EVE=$(node -e 'const d = new Date(process.argv[1] + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() - 1); console.log(d.toISOString().slice(0, 10))' "$VISIT")
# The offset must be the studio's (America/New_York) on $EVE: -05:00 in winter
# (EST), -04:00 from the second Sunday in March to the first Sunday in
# November (EDT). With the wrong one, the clock lands an hour off and 16:59
# reads as 15:59 or 17:59.
OFF=-05:00

clock "${EVE}T16:59:00${OFF}"
addr $KARA    # 404 {"error":"not_found"}; GET /api/v1/bookings shows canShowAddress false
clock "${EVE}T17:00:00${OFF}"
addr $KARA    # 200 {"address":"123 Example Lane, Springfield","addressNote":"Side door, ring the bell."}
              # with cache-control: private, no-store; canShowAddress is now true
addr $MIA     # 404 {"error":"not_found"}, byte for byte the same as Kara's at 16:59
curl -s -X POST localhost:3000/api/dev/clock -d '{"reset":true}' -H 'content-type: application/json'
```

The demo persona (`persona_demo`) is not held to the window (owner ruling):
for any of its upcoming booked visits, at any time of day, `canShowAddress` is
true and the route returns a fixed placeholder, never Yoyo's address, even if
she has none set. Book one as the demo persona and `curl` its id the same way.
For everyone else, clearing the address in Yoyo's Settings makes every call a
404 and `canShowAddress` false.

In the app: with the clock at `${EVE}T17:00:00${OFF}`, launch as Kara and My
appointment shows **Show address** under her card (pull to refresh if the
app was already open; coming back from the background reloads it too). Tap
it for the address and the arrival note. Send the app to the background
(Home) and back: the address is gone and the button is back. Set the clock to
16:59 and tap it again: the neutral "The address isn't available right now.
Message Yoyo if you need it." `ShowAddressUITests` runs the same steps, and
the demo persona's placeholder.

The clock also drives booking rules (the window and "today"), so you can test
"28 days ahead" or "today is never bookable" the same way. There is no
minimum-notice rule in v1.

### A failed send, retried by the tick

Every tick ends with `noticeRetry` (ADR 0117). It resends a failed **inline**
notice (booking notices, a new member, a request decision, a message, the
report email) from its stored payload once 5 minutes have passed since its
last attempt, if what it says is still true and it is under 3 hours old.
It takes back one stuck in `claimed` for over 10 minutes. Job-owned notices
(reminder, briefing, unpaid nudge, request card, member ask, the cron's
decline) are left to their jobs. The row's `updatedAt` is wall-clock time and
the tick compares it with the dev clock, so moving the clock forward makes a
row due at once. Two fakes fail on purpose: the push token `fa11` × 16
(`FAKE_PUSH_FAILING_TOKEN`) fails every send and stays registered, and
`FAKE_EMAIL_FAIL=1` in `.env.local` makes the fake email refuse every send
(`next dev` reloads the file on save; take the line out to let it through
again).

```bash
B=localhost:3000; J='content-type: application/json'
FAIL=$(printf 'fa11%.0s' {1..16}); GOOD=$(printf 'ab%.0s' {1..32})
KARA=$(curl -s -X POST $B/api/dev/signin -H "$J" -d '{"persona":"persona_l1"}' | jq -r .token)
tick() { curl -s -H "Authorization: Bearer dev-cron-secret" $B/api/cron/tick | jq -c .jobs.noticeRetry; }
later() { curl -s -X POST $B/api/dev/clock -H "$J" -d "{\"now\":\"$(date -u -v+${1}M +%Y-%m-%dT%H:%M:%SZ)\"}"; }
dev() { curl -s -X POST $B/api/dev/notify -H "$J" -d "$1" | jq -c '{status, error}'; }

# Kara's only device fails. The key is a real event: Yoyo's seeded message
# msg_kara_4 (a "message" notice holds while the message exists).
curl -s -X POST $B/api/v1/devices -H "$J" -H "authorization: Bearer $KARA" -d "{\"token\":\"$FAIL\",\"apnsEnv\":\"sandbox\"}"
dev '{"to":"persona_l1","event":"message_from_owner","key":"message:msg_kara_4","data":{"text":"Hi Kara"}}'
# → {"status":"failed","error":"push: fake_failure"}; the Notice row: failed, attempts 1, payload set
tick              # → {"sent":0,…}: still inside the 5-minute backoff

# Her phone registers a working token; five minutes on, the tick resends it.
curl -s -X DELETE $B/api/v1/devices -H "$J" -H "authorization: Bearer $KARA" -d "{\"token\":\"$FAIL\"}"
curl -s -X POST $B/api/v1/devices -H "$J" -H "authorization: Bearer $KARA" -d "{\"token\":\"$GOOD\",\"apnsEnv\":\"sandbox\"}"
later 6; tick     # → {"sent":1,…}; /dev/outbox has "Yoyo: Hi Kara" to $GOOD; the row is sent, attempts 2, payload null
tick              # → {"sent":0,…}: nothing twice
```

**A notice no longer true is not resent.** With the failing token back as
Kara's only device, send a change Kara's booking never had (the seeded
`bk_kara_tomorrow` has had no changes, so change 1 is not its latest), move
the clock on and tick:

```bash
dev '{"to":"persona_l1","event":"booking_changed","key":"booking-change:bk_kara_tomorrow:1","data":{"bookingId":"bk_kara_tomorrow","date":"2027-01-01","startMinute":600}}'
later 12; tick    # → {"sent":0,"skipped":1,…}: given up quietly, no push
# The row: failed, attempts 3, payload null, lastError "stale: booking changed again since";
# the server log has "[notices] not resending notice <id> (booking-change:bk_kara_tomorrow:1): stale: …"
```

A real reminder that failed is never touched by `noticeRetry` (no payload is
stored for it); the `reminders` job re-checks and resends it while it is due.

To see a give-up, keep only the failing token, send under another real key
(`message:msg_kara_2`) and tick twice more with the clock 6 and 12 minutes on:
`{"failed":1}` each time, `attempts` reaches 3, the payload is cleared, and
the server log has one `[notices] gave up on notice <id> (<key>, push) after 3 attempts`.
Later ticks leave it alone.

The report email works the same way: with `FAKE_EMAIL_FAIL=1`, report one of
Yoyo's messages as Kara (`POST /api/v1/reports`, §3; still `200 {ok:true}`,
and the email runs after the response). Its `report-email:<reportId>` row is
`failed` with `email: fake_failure`. Take the line out of `.env.local`, move
the clock 6 minutes on and tick: `{"sent":1}` and one `email` entry in the
outbox. Left failing, the third attempt logs
`[notices] REPORT EMAIL GIVEN UP: notice <id> (report-email:<reportId>) after 3 attempts; read the report in the database`.

A row stuck in `claimed` (its function died between the claim and the
outcome) is picked up once the clock is more than 10 minutes past its last
write: insert one with `psql` (`status 'claimed'`, a real allowlisted key such
as `message:msg_kara_1`, and a `payload` like the one `message:msg_kara_4`
stored), move the clock 11 minutes on and tick. It is sent, with `attempts` 2
(the lost attempt counts) and `lastError` cleared.

Reset the clock when done: `curl -s -X POST $B/api/dev/clock -H "$J" -d '{"reset":true}'`
(`later` uses macOS `date -v`; on Linux, `date -u -d "+6 min" …`).

## 5. Pushes and the in-app record

There are no texts (ADR 0110). Every notice is a push to each of the user's
devices and, for an active client, a **system line** in their thread with
Yoyo (`Message.system`, keyed by the notice's key in `Message.noticeKey`, so
a retry never writes a second line). Owner alerts are push only. A removed or
declined person gets no line: their stage screen is the record.

Every fake push, and every fake email (kind `email`, the developer's copy of a client's report, ADR 0114), lands in the **outbox**:

- `http://localhost:3000/dev/outbox` — a live table.
- `curl -s 'localhost:3000/api/dev/outbox?to=dev-owner-device' | jq` — JSON, for one device.

The record lines are in the database and the messages API:
`GET /api/v1/messages` as the client (`"system": true` on each line) or
`GET /api/v1/owner/threads/<clientId>` as Yoyo.

The seed gives Yoyo a fake device (`dev-owner-device`, sandbox), so owner
pushes ("New booking", "Booking moved", "Cancelled") show up in the outbox. The
seed also deletes Notice rows that name seeded bookings (`bk_kara_tomorrow`
and the rest), so after a re-seed changing or cancelling Kara's visit
notifies her again instead of being skipped as a duplicate (a re-seed also
deletes the personas' messages, record lines included).

To give a persona a **device**, register a token as them the way the app
does (`POST /api/v1/devices`; any 32–200 hex characters). The token
`dead` × 16 is the fake's dead phone: a push to it answers `410 Unregistered`,
and `notify()` deletes its row, as it would for a deleted app:

```bash
signin() { curl -s -X POST localhost:3000/api/dev/signin -H 'content-type: application/json' -d "{\"persona\":\"$1\"}" | jq -r .token; }
K="authorization: Bearer $(signin persona_l1)"
curl -s -X POST localhost:3000/api/v1/devices -H "$K" -H 'content-type: application/json' \
  -d "{\"token\":\"$(printf 'ab%.0s' {1..32})\",\"apnsEnv\":\"sandbox\"}"   # {"ok":true}
curl -s -X DELETE localhost:3000/api/v1/devices -H "$K" -H 'content-type: application/json' \
  -d "{\"token\":\"$(printf 'ab%.0s' {1..32})\"}"                           # {"ok":true}
```

To make the **server** send something, through the real `notify()` (Notice
ledger, copy, channels), post to the dev-only notify route. A `pnpm tsx` script
calling `notify()` records in its own process's outbox, not the dev server's,
so this is the way to see a server send on `/dev/outbox`:

```bash
curl -s -X POST localhost:3000/api/dev/notify -H 'content-type: application/json' \
  -d '{"to":"persona_l1","event":"booking_cancelled_by_owner","key":"try-1",
       "data":{"bookingId":"bk_kara_tomorrow","date":"2026-12-04"}}'
# → {"status":"sent","channels":["record"]}   (plus "push" once Kara has a device)
# The same key again → {"status":"skipped","reason":"duplicate"}: one line in her thread.
```

`to` is a user id (nothing is sent to a bare number); `event` is any row of the table at
the top of `src/lib/notify.ts`, and `data` its fields (the `EventData` type).
The key stays in the `Notice` table, so pick a fresh one per try (or delete
`Notice` rows with that key prefix afterwards).

To see pushes **in the Simulator**, including what a tap opens:

- Start the server with `SIM_PUSH=1`; each fake push is also sent with
  `xcrun simctl push booted dev.myhumblecoder.nailspa <payload>`. Allow
  notifications in the app first. `simctl push` targets the booted
  Simulator, not a user: owner pushes for the seeded `dev-owner-device`
  ("New booking", "Booking moved", "Cancelled") pop up there too, even while a
  client persona is signed in. That is the fake, not a leak; check who a push
  was for in the outbox.
- Or send one by hand: `scripts/sim-push.sh /owner/requests/<id> "New request" "Priya Shah wants to join"`
  writes a payload with the `route` key and pushes it (`SIM_UDID=<udid>`
  when more than one simulator is booted).
- The app asks for notification permission once the person has sent a join
  request or been admitted (ADR 0110 Q8); never on the sign-in or terms
  screens. Sign in as Yoyo or an active client and tap Allow once;
  `scripts/ios-test.sh ui` does this for you (PushRouteUITests). To ask
  again, reset the permission: `xcrun simctl privacy booted reset all
  dev.myhumblecoder.nailspa`, or delete the app.
- Turn them off in Settings › Notifications › YoCandy and come back: Visit
  (client) and Today (Yoyo) show "Notifications are off", and the app sends
  `DELETE /api/v1/devices` for this phone's token. While allowed, each launch
  sends `POST /api/v1/devices {token, apnsEnv}` (Debug: `sandbox`); sign-out
  sends the token with it. A Simulator may get no APNs token at all; the
  Debug-only `-DevDeviceToken <hex>` stands in for one.
- Debug-only launch arguments for the permission, so a UI test (or you)
  needn't answer a system prompt: `-UITestNotifications
  authorized|denied|notDetermined` replaces iOS's permission, and
  `-UITestNotificationsAnswer authorized|denied` is what it "answers" when
  the app asks. The UI tests pass `-UITestNotifications authorized` unless
  they are about the permission.
- Every client notification also leaves a system line in their thread
  with Yoyo: centred grey text with its time, not a bubble, and the same
  in Yoyo's view of the thread (ux-design §6.1). `POST /api/dev/notify`
  with `request_approved` for `persona_l2` makes one.
- `xcrun simctl openurl booted nailspa://<route>` (any push route, `i/<code>`
  or `m/<id>`) asks "Open in “YoCandy”?" first; tap Open. A link or push
  while signed out is held and opens after sign-in.

Tap the banner: the app should open that screen. That is the notification-routing
check Roughly never had.

## 6. Automated tests

```bash
pnpm lint && pnpm build && pnpm typecheck && pnpm exec vitest run   # server
scripts/ios-test.sh unit     # XCTest, no server needed (what CI runs)
scripts/ios-test.sh ui       # db:push + db:seed, starts next dev with fakes,
                             # runs the XCUITest smoke flows, stops the server
scripts/ios-test.sh ui --reset   # the same with pnpm db:reset (a person only)
```

Both iOS modes use the first available iPhone simulator, so they work on any
runtime. UI tests sign in through the dev route with
`-UITestPersona <id>`, never through Apple's sheet (`SignInUITests` checks
only that the signed-out screen offers Sign in with Apple and nothing else).

`ui` seeds whatever `DATABASE_URL` points at (environment, then `.env.local`).
When several people or agents test at once, give each checkout its own
database on the shared Postgres:
`docker exec nail-spa-db-1 createdb -U postgres nail_spa_<you>` and point
`.env.local`'s `DATABASE_URL` at it. It starts its own `next dev` on
`NAILSPA_UI_PORT` (default 3000) and passes that URL to the app as
`-APIBaseURL`. If the port is taken (your own `pnpm dev`, or another
checkout's) it stops before seeding; run
`NAILSPA_UI_PORT=3100 scripts/ios-test.sh ui`. It stops only the server it started
([ADR 0076](adrs/0076-ui-tests-seed-without-reset.md)).

**The UI tests spend one-shot seed state, so every `ui` run needs its fresh
seed** (the script seeds before it runs; the seed also empties `RateLimit`, so
no limit carries over between runs):

- `OnboardingUITests` takes Nina through the terms on the real screen to the
  join form (there is no phone step, ADR 0110). Its other two tests sign in
  brand-new people through the app's own Sign in with Apple code
  (`-DevAppleIdentityToken`, so `.env.local` needs `AUTH_JWKS_OVERRIDE` from
  `.env.example`): one Apple gave no name, one whose Apple name broke the
  person-name rule. Each must give a name on the terms screen, and each is
  deleted at the end.
- `RequestPendingUITests` sends Nina's one request ever
  (`JoinRequest.requesterId` is unique). It finds her at the join form after
  `OnboardingUITests`; run alone, it drives the terms screen itself.
- `VouchUITests` answers Kara's one ask (`conf_priya_kara`), which is final and
  hands Priya's request to Yoyo.
- `YoyoRemovesMiaUITests` (in `RemoveClientUITests.swift`) clears Mia's
  pause, books her a visit and removes her, then opens the app as Mia on the
  closed screen. Its name makes it the last class, because every earlier one
  that signs in as Mia needs her as seeded; the seed puts her back. It uses
  no Apple sign-in: the classes before it already use all 30 of an hour's
  `signin:ip` window.
- They depend on XCTest running classes in name order (the default; the scheme
  does not randomise): `OnboardingUITests` needs Nina still at the terms,
  so it runs before anything moves her on, `OwnerApprovesUITests`
  and `PushRouteUITests` read `req_priya` before `VouchUITests` answers it,
  and `YoyoRemovesMiaUITests` removes Mia after everything else.
  Running one of those classes alone, or the suite twice without re-seeding,
  fails for that reason, not because of a bug. Re-run `pnpm db:seed` (or
  `scripts/ios-test.sh ui`) first.

You can launch the app as a persona by hand too: add
`-UITestPersona persona_l1` to the scheme's launch arguments (Debug only).

## 7. Real providers, one at a time

Each fake can be swapped for the real thing locally to check an integration.
There is no texting provider to swap (ADR 0110). Real Sign in with Apple needs a build signed by the
team, an App ID with the Sign in with Apple capability, and an Apple ID
signed in on the Simulator or device; the server then needs
`AUTH_JWKS_OVERRIDE` removed from `.env.local` so it checks Apple's real keys.
Real push needs a physical device. Universal links (`https://…/i/…`) need the
real domain, so they are checked on TestFlight; locally `nailspa://` stands in.

## Why this exists

Roughly's app always talks to production, so phone testing against a local
server was impossible without a code change, and one onboarding bug took three
releases of guessing from production logs. Here the whole loop is local from the
first commit. A fix that depends on a real provider's behaviour (APNs's
answers, Apple's token endpoints) can only be proven against that
provider — say so in the PR rather than implying a local run settled it.
