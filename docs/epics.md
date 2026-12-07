# Nail Spa — Epics and stories (v1)

**Status:** plan for owner approval, 2026-11-30 · **What:** [PRD.md](PRD.md) · **How:** [architecture.md](architecture.md) · **Look and copy:** [ux-design.md](ux-design.md) · **Local loop:** [local-testing.md](local-testing.md)

> **Changed by [ADR 0110](adrs/0110-iphone-only-apple-sign-in-no-phone-no-sms.md) (2026-12-04):** iPhone only, Sign in with Apple only, no phone numbers, no SMS or Twilio, and an in-app address window. Stories it changes carry a banner; the story text below it is the original plan. Where this file mentions phones, `000000`, texts, Google or the website's client screens, ADR 0110 and [architecture.md](architecture.md) win.

This file is the work plan. Every `### S<epic>.<n>` block below becomes one
GitHub issue (one PR into `develop`, roughly 1–2 days of work) via the
`<!-- issue: ... -->` line under its heading. Engineers are the role agents in
`.claude/agents/`; every PR is reviewed by `reviewer` before it merges.

## How to read a story

- **TDD.** Write the named test files first and watch them fail (red), make
  them pass (green), then tidy (refactor). Stories with no logic (pure layout,
  ops) say what is verified instead.
- **Definition of done** is the same shape everywhere. The server command is
  written in the order `AGENTS.md` requires — `pnpm lint && pnpm build &&
  pnpm typecheck && pnpm exec vitest run` — because `typecheck` needs the route
  types that `build` generates.
- **"Verified locally"** is never optional. It names the persona, the seed
  state, and the exact Simulator / browser / `curl` steps. Stack:
  `docker compose up -d && pnpm db:reset && pnpm dev` with `.env.local` from
  `.env.example` (`DEV_AUTH=1`, fake providers). Phone code is `000000`.
  Outbox: `http://localhost:3000/dev/outbox`. Cron:
  `curl -s -H "Authorization: Bearer dev-cron-secret" localhost:3000/api/cron/tick | jq`.
  Clock: `POST /api/dev/clock {now}` / `{reset:true}`.
- **Seed personas** (fixed ids, `prisma/seed.ts`): `persona_owner` Yoyo
  `+15555550100` · `persona_l1` Kara Lee `+15555550101` · `persona_l2` Mia Chen
  `+15555550102` · `persona_requester` Priya Shah `+15555550103` ·
  `persona_newcomer` Nina `+15555550104` (no phone yet) · `persona_removed` Rae
  `+15555550105` · `persona_demo` App Review `+15555550106`. Dev invite:
  `nailspa://i/DEVINVITE0000000000000` (Kara → Nina's number).
- **Already delivered** (do not rewrite or duplicate; build on, and extend in
  place with tests when a story needs more): `src/lib/membership.ts`
  (`canInvite`, `inviteeDepth`, `MAX_DEPTH`/`REQUEST_DEPTH`, `phraseMatches`,
  `inviteState`, `requestStage`, `requestWarnings`, `normalizePhone`,
  `normalizeEmail`, `isBlocked`, `nameSimilarity`, `matchMember`) and
  `src/lib/booking.ts` (`addDays`, `formatTime`, `startTimes`, `bookableDates`,
  `canBook` → `BookingRefusal`, `dayHoldFor`, `applyNoShow`,
  `canClientChange`) — 74 tests in all. `admissionStage()` belongs in
  `membership.ts`; if it is not there when S2.4 starts, S2.4 adds it there.
  `src/lib/apiAuth.ts` already stores sessions as sha256 `tokenHash`
  (`hashToken`, `createBearerSession`, `authenticateBearer`,
  `revokeBearerSession`, tested in `src/lib/apiAuth.test.ts`); it still calls
  `new Date()`, which S2.1 switches to `clock.ts`. Also from Roughly:
  `appleToken.ts`, `push.ts`, `devices.ts`.
- **Decisions have ADRs** (`docs/adrs/`, AGENTS.md "Decisions"). Stories cite
  the ADR they implement. Every story's Definition of done includes "ADR
  added/superseded if this story makes or changes a decision"; the reviewer
  fails a PR that changes a decision without one.

## Owner decisions applied in this plan

1. Invites require the friend's **mobile number**; there are no email invites in v1.
2. Evening briefing: Claude may narrate **schedule facts only**; Yoyo's private
   notes are appended **verbatim by code** and are never sent to the model.
3. Cron is planned **hourly** on Vercel Pro (`0 * * * *`) and must still work
   if Vercel runs it **once a day**: the daily fallback schedule is `0 1 * * *`
   (01:00 UTC = 20:00 EST / 21:00 EDT), late enough that every evening job is
   due in both DST offsets (ADR 0054; see S11.2).
4. Bundle ID stays `dev.myhumblecoder.nailspa`.
5. Website: Tailwind 4 + our own components; no shadcn.
6. Everything runs locally end to end in the Xcode iOS Simulator against the local
   stack (fakes, personas, seed).
7. Resolved contradictions (the orchestrator's rulings; other docs/ADRs are
   being aligned separately): approved requesters get `invitedById` = the first
   member who confirmed YES, `joinedVia REQUEST` (ADR 0070); clearing a pause
   resets `noShowCount` **and** `bookingPaused` (ADR 0006); the unpaid nudge is
   an owner push at 18:00 studio time; join requests always get the same
   "request received" response with no visible lockout; today is never
   bookable and there is no notice or evening cut-off in v1 (ADR 0007;
   `minNoticeHours` is being removed from the schema); the address is never
   in-app (ADR 0068); a no-show releases `dayHold` (`booking.dayHoldFor`);
   name matching is code-only — a tie is "no match", no model tie-break (ADR
   0048); FILTERED requests never reach Yoyo, and there is no block-on-decline
   toggle and no refused count; tabs per ADR 0064/0065.
8. PR #1 review rulings: invite preview is only `{valid, inviterFirstName?}`
   and every unusable link (expired, used, revoked, unknown, or a different
   number found after verification) shows one generic message; inviting an
   existing client answers "Invite sent" and texts nothing (ADR 0037);
   availability returns `{date, state}` for every date in the window and a
   non-bookable date's detail is `404 not_bookable` (ADR 0067); the reminder
   key is `reminder:<bookingId>:<date>` (ADR 0071); Yoyo decides a request
   only from `WITH_OWNER` (ADR 0003); `membership.isBlocked` compares
   `{kind, valueHmac}` candidates and `blocklist.ts` owns hashing; moving a
   visit never counts the visit being moved (`canBook` `moving` context).

Out of scope for v1: AI-drafted refusal wording (static copy from ux §6.3 is
used), AI tie-breaking in name matching, "Add Apple / Google sign-in" from
Settings, the owner web UI, a "Refused automatically" count, "Also block this
number" on decline, a booking notice / evening cut-off.

---

## Milestones

| Milestone | Goal | Exit check (all locally, then where noted on Vercel preview) |
|---|---|---|
| **M1 Foundation** | Repo guardrails, CI, database + seed, provider fakes, sessions, dev personas, real sign-in (web + iOS), phone, terms, `/me` stage machine, iOS shell (router, persona picker, theme), web shell | Every persona signs in on Simulator and web and lands on the screen for its stage; Nina completes phone `000000` → terms |
| **M2 Membership** | Invites, join requests, vouching, AI request card, approve/decline, clients, notes, remove/block | Nina redeems the dev invite; Priya's card is approved by Yoyo; Mia removed and sees the neutral screen |
| **M3 Booking** | Services, settings, availability, book/change/cancel (web + iOS), owner Today/Calendar, closed days, no-shows, payments + Venmo | Kara books, changes, cancels; Yoyo clears Mia's pause (S8.1), then Mia tries Kara's day and gets `409 day_taken`; Yoyo marks completed/paid/no-show |
| **M4 Communication** | Messages, push registration + routing, cron (reminders, briefing, deadlines, unpaid nudge), real Twilio/APNs, account edit/delete | Clock to 17:05 → tick → reminder in outbox and Simulator banner; tap routes; second tick all `skipped` |
| **M5 Launch** | Legal pages, review readiness, universal links, production env, TestFlight, App Store | Yoyo running owner mode from TestFlight against production |

## Dependency graph (epics)

```
 E1 Tooling/CI ──┬──▶ E2 Server foundation ──┬──▶ E3 Sign-in & admission ──┬──▶ E6 Invites ─────┐
                 │   (time, clock, fakes,    │                             ├──▶ E7 Join reqs ───┤
                 │    seed, sessions, /me,   │                             └──▶ E12 Account     │
                 │    notify)                │                                                  │
                 │                           ├──▶ E9 Booking (API) ──┬──▶ E11 Cron & push ◀────┤
                 │                           │                       │        ▲                 │
                 │                           └──▶ E8 Clients/remove  │        │                 │
                 │                                                   │   E10 Messages           │
 E4 iOS shell ───┴──(needs /me, dev sign-in)──▶ iOS screens in E6–E12 ◀┘                         │
 E5 Web shell ───────(needs /me)──────────────▶ web screens in E6, E7, E9, E10, E12             │
                                                                                                ▼
                                                                          E13 Launch (needs everything)
```

## Build order and the critical path to the first vertical slice

**First vertical slice = "sign in as a persona → book → owner sees it", on the
Simulator, against the local stack.** It is reached before any of M2: the
booking stories are labelled M3 but are scheduled right after the M1 core.

```
 Server lane:  S1.1 → S2.1 → S2.3 → S2.4 → S9.1 → S9.2 → S9.3 ─┐
                       └→ S2.2 → S2.5 ──────────────┘ (into S9.2)  │
 iOS lane:     S4.1 ─────────────→ S4.2 (needs S2.4) → S9.5 ─────→ S9.6   ◀── SLICE DONE
 Web lane:     S5.1 → (S5.2 after S3.3/S3.4) → S9.9   (web slice, not on the critical path)
```

**Critical path (8 PRs):** S1.1 → S2.1 → S2.3 → S2.4 → S9.1 → S9.2 → S9.3 →
S9.6. S4.1, S4.2 and S9.5 run alongside in the iOS lane; S2.2 → S2.5 run
alongside in a second server lane. With two engineers working in parallel, the slice is about
eight working days away.

Then, in order (two or three engineers at a time):

1. **Rest of M1:** S3.1, S3.3, S3.4, S4.3, S4.4, S5.2, S3.2, S4.5, S1.2 (owner starts A2P paperwork on day 1).
2. **Rest of M3:** S9.4, S9.7, S9.8, S9.9 — booking becomes complete.
3. **M2:** S6.1 → S6.2/S6.3; S7.1 → S7.2 → S7.3 → S7.4 → S7.5/S7.6/S7.7; S8.1 → S8.2.
4. **M4:** S10.1 → S10.2/S10.3; S11.1 → S11.2 → S11.3/S11.4 → S11.5; S11.6; S12.1 → S12.2/S12.3.
5. **M5:** S13.1 → S13.2 → S13.3 → S13.4 → S13.5.

| Epic | Milestone | Stories |
|---|---|---|
| E1 Repo tooling and guardrails | M1 | 2 |
| E2 Server foundation | M1 | 5 |
| E3 Sign-in and admission | M1 | 4 |
| E4 iOS app shell | M1 | 5 |
| E5 Website shell | M1 | 2 |
| E6 Invites | M2 | 3 |
| E7 Join requests and vouching | M2 | 7 |
| E8 Clients, notes and removal | M2 | 2 |
| E9 Booking | M3 | 9 |
| E10 Messages | M4 | 3 |
| E11 Notifications and scheduled jobs | M4 | 6 |
| E12 Account | M4 | 3 |
| E13 Launch | M5 | 5 |
| **Total** | | **56** |

---

## E1 — Repo tooling and guardrails

**Goal:** the repo protects production by default and every PR gets the same checks. **Milestone:** M1 Foundation.

### S1.1 — Package scripts, git hooks, agent guard and server CI
<!-- issue: milestone="M1 Foundation" labels="story,infra" depends="" -->

**As a** developer (human or agent) **I want** one-command database reset/seed, a pre-push guard and a server CI workflow **so that** the local loop is reproducible and nothing reaches `main` by accident.

**Scenarios**
```gherkin
Feature: Repo guardrails
  Scenario: Reset refuses a remote database
    Given DATABASE_URL points at "ep-cool-123.neon.tech"
    When I run "pnpm db:reset"
    Then it exits non-zero with "Refusing: db:reset only runs against localhost"
    And no schema change is made

  Scenario: Push to main is blocked locally
    Given the hooks are installed by "pnpm install"
    When I run "git push origin HEAD:main"
    Then the pre-push hook refuses with a message naming AGENTS.md

  Scenario: An agent tries to bypass the hook
    When an agent runs "git push --no-verify origin main"
    Then .claude/hooks/guard-bash.mjs denies the command

  Scenario: CI runs on a PR to develop
    Given a PR that changes src/
    Then ci.yml runs install, lint, build, typecheck and "pnpm exec vitest run"
```

**Acceptance criteria**
- [ ] `package.json` scripts: `db:push` (`prisma db push`), `db:seed` (`tsx prisma/seed.ts`), `db:reset` (`node scripts/db-reset.mjs`: guard, then `prisma db push --force-reset --skip-generate`, then seed), `test:db` (`vitest run --config vitest.db.config.ts`), `prepare` (`git config core.hooksPath .githooks`). `tsx` added to devDependencies.
- [ ] `src/lib/localDbGuard.ts` exports `assertLocalDatabase(url)`: allows only host `localhost` / `127.0.0.1`; used by `scripts/db-reset.mjs` and (in S2.3) `prisma/seed.ts`.
- [ ] `.githooks/pre-push` refuses any push whose remote ref is `refs/heads/main` (copied from Roughly, adapted).
- [ ] `.claude/hooks/guard-bash.mjs` + `.claude/settings.json` (PreToolUse on Bash) deny `git push … main`, `--no-verify`, `prisma db push` with a non-localhost URL, and `gh workflow run ios-cd.yml`.
- [ ] `.github/workflows/ci.yml`: on `pull_request` and `push` to `main`/`develop`; `paths-ignore: ios/**, .github/workflows/ios.yml`; Node 24; pnpm from `packageManager`; dummy `DATABASE_URL`; `pnpm install --frozen-lockfile`, `lint`, `build`, `typecheck`, `pnpm exec vitest run`.
- [ ] `vitest.config.ts` includes `.claude/hooks/*.test.ts`; `vitest.db.config.ts` includes only `**/*.db.test.ts` (excluded from the default run).
- [ ] README "Run it locally" uses `pnpm db:reset`.

**Definition of done**
- [ ] Tests written first (red) and passing: `src/lib/localDbGuard.test.ts`, `.claude/hooks/guard-bash.test.ts`
- [ ] `pnpm lint && pnpm build && pnpm typecheck && pnpm exec vitest run` green
- [ ] Verified locally: `docker compose up -d && pnpm install && pnpm db:reset` succeeds (seed may be a stub until S2.3); `DATABASE_URL=postgresql://x@db.example.com/x pnpm db:reset` refuses; `git push --dry-run origin HEAD:main` is refused by the hook
- [ ] Docs updated if behaviour/architecture changed (README, local-testing §1 if commands differ)
- [ ] ADR added/superseded if this story makes or changes a decision (see AGENTS.md › Decisions)
- [ ] PR into `develop` reviewed by the reviewer agent

**Files**: create `scripts/db-reset.mjs`, `src/lib/localDbGuard.ts`, `src/lib/localDbGuard.test.ts`, `.githooks/pre-push`, `.claude/hooks/guard-bash.mjs`, `.claude/hooks/guard-bash.test.ts`, `.claude/settings.json`, `.github/workflows/ci.yml`, `vitest.db.config.ts`; modify `package.json`, `vitest.config.ts`, `README.md`

### S1.2 — Twilio A2P 10DLC registration pack (owner-gated)
<!-- issue: milestone="M1 Foundation" labels="story,infra,docs" depends="" -->

> **Changed by [ADR 0110](adrs/0110-iphone-only-apple-sign-in-no-phone-no-sms.md):** moot: there is no Twilio and no A2P 10DLC registration. Closing or changing the Twilio account is the owner's call.

**As the** owner **I want** the A2P 10DLC brand and campaign submitted in week one **so that** texts are deliverable by launch (approval takes days to weeks).

**Scenarios**
```gherkin
Feature: A2P 10DLC
  Scenario: Registration pack is ready for the owner
    Given docs/twilio-a2p.md lists the brand details, campaign description, sample messages and opt-in story
    When the owner submits the Brand and a low-volume Standard campaign
    Then the submission date and campaign SID are recorded in docs/twilio-a2p.md

  Scenario: Sample messages match the product
    Given the seed and the fake SMS provider
    When I trigger an invite, a booking confirmation and a reminder locally
    Then each outbox text matches a sample message in docs/twilio-a2p.md
```

**Acceptance criteria**
- [ ] `docs/twilio-a2p.md`: brand fields (legal name, EIN placeholder, address, website), campaign use case, description, 5 sample messages copied from ux-design §6.1 (invite, confirmation, reminder, cancellation, member ask), opt-in story (verified their own number / gave it to a friend who invited them), STOP/HELP text, fallback plan (toll-free verification).
- [ ] Verify service settings documented: US-only geo permissions, Fraud Guard on.
- [ ] The agent does **not** touch Twilio; the owner performs registration (AGENTS.md "Ask first") and records status.

**Definition of done**
- [ ] Tests written first (red) and passing: n/a (documentation and an owner action); the sample-message check is manual
- [ ] `pnpm lint && pnpm build && pnpm typecheck && pnpm exec vitest run` green
- [ ] Verified locally: after S2.5/S6.1/S9.2 merge, compare outbox texts for Nina's invite and Kara's booking with the samples; update samples if copy changed
- [ ] Docs updated if behaviour/architecture changed
- [ ] ADR added/superseded if this story makes or changes a decision (see AGENTS.md › Decisions)
- [ ] PR into `develop` reviewed by the reviewer agent

**Files**: create `docs/twilio-a2p.md`

---

## E2 — Server foundation

**Goal:** the pieces every feature stands on: studio time, the one clock, provider fakes, seed + personas, sessions + authorization, `/me`, and the send ledger. **Milestone:** M1 Foundation.

### S2.1 — Studio time, clock, settings and the dev-tools guard
<!-- issue: milestone="M1 Foundation" labels="story,server" depends="S1.1" -->

**As a** developer **I want** one place that converts time, one source of "now" and one dev-tools switch **so that** every rule is testable at any moment and dev routes can never exist in production.

**Scenarios**
```gherkin
Feature: Studio time
  Scenario: DST does not shift a slot
    Given the studio zone is "America/New_York"
    When I convert date "2026-03-08" minute 600 to an instant
    Then it is "2026-03-08T14:00:00Z"
    And on "2026-11-01" minute 600 it is "2026-11-01T15:00:00Z"

  Scenario: Today in the studio near midnight UTC
    Given now is "2026-12-02T03:30:00Z"
    Then todayInStudio(now) is "2026-12-01"

Feature: Dev clock
  Scenario: Time travel locally
    Given DEV_AUTH=1 and NODE_ENV=development
    When I POST /api/dev/clock {"now":"2026-12-01T17:05:00-05:00"}
    Then clock.now() returns that instant until I POST {"reset":true}

  Scenario: Dev routes are absent in production
    Given NODE_ENV=production and DEV_AUTH=1
    When I POST /api/dev/clock
    Then the response is 404
```

**Acceptance criteria**
- [ ] `src/lib/studioTime.ts`: `todayInStudio(now, tz)`, `studioInstant(date, minute, tz)`, `studioDateAndMinute(instant, tz)`, `formatStudioDate(date)` → `"Thu 4 Dec"`; re-exports `addDays` and `formatTime` from `booking.ts` rather than duplicating them. `Intl.DateTimeFormat` only, no date library (ADR 0043, 0044).
- [ ] `src/lib/clock.ts`: `now()`; honours `DEV_NOW` and the runtime override only when `devToolsEnabled()`; override stored on `globalThis`.
- [ ] `src/lib/devTools.ts`: `devToolsEnabled()` = `NODE_ENV !== 'production' && DEV_AUTH === '1'`; `devOnly(handler)` wrapper returning 404.
- [ ] `src/lib/settings.ts`: `getSettings()` reads row `id=1`, creating it with schema defaults if missing; typed result.
- [ ] `POST /api/dev/clock` `{now}` | `{reset:true}` → `200 {now}`; 400 on an unparseable instant; 404 outside dev.
- [ ] `src/lib/apiAuth.ts` takes "now" from `clock.now()` instead of `new Date()` (session expiry on create and on read); `src/lib/apiAuth.test.ts` updated to drive expiry through the clock.

**Definition of done**
- [ ] Tests written first (red) and passing: `src/lib/studioTime.test.ts` (both 2026 DST transitions, midnight edges), `src/lib/clock.test.ts`, `src/lib/devTools.test.ts`, `src/lib/settings.test.ts`, `src/app/api/dev/clock/route.test.ts` (404 with `NODE_ENV=production`), `src/lib/apiAuth.test.ts` (expiry via the dev clock)
- [ ] `pnpm lint && pnpm build && pnpm typecheck && pnpm exec vitest run` green
- [ ] Verified locally: `pnpm dev`, `curl -X POST localhost:3000/api/dev/clock -H 'content-type: application/json' -d '{"now":"2026-12-01T17:05:00-05:00"}'` returns that instant; `pnpm build && DEV_AUTH=1 pnpm start` and the same curl returns 404
- [ ] Docs updated if behaviour/architecture changed
- [ ] ADR added/superseded if this story makes or changes a decision (see AGENTS.md › Decisions)
- [ ] PR into `develop` reviewed by the reviewer agent

**Files**: create `src/lib/studioTime.ts`, `src/lib/clock.ts`, `src/lib/devTools.ts`, `src/lib/settings.ts`, `src/app/api/dev/clock/route.ts` and a `.test.ts` beside each; modify `src/lib/apiAuth.ts`, `src/lib/apiAuth.test.ts`

### S2.2 — Provider seams, fakes and the dev outbox
<!-- issue: milestone="M1 Foundation" labels="story,server" depends="S2.1" -->

> **Changed by [ADR 0110](adrs/0110-iphone-only-apple-sign-in-no-phone-no-sms.md):** no Twilio seams. The providers are push, LLM and Apple revoke only; no `000000` code, and the outbox holds pushes, not texts or codes (S6).

**As a** developer **I want** texts, codes, pushes and AI calls behind small interfaces with fakes **so that** every flow runs locally with no credentials and production fails loudly if misconfigured.

**Scenarios**
```gherkin
Feature: Fake providers
  Scenario: Fake verification accepts only 000000
    Given SMS_PROVIDER is unset and NODE_ENV=development
    When checkVerification("+15555550104", "000000")
    Then it returns approved
    And "123456" returns not approved

  Scenario: Fake text lands in the outbox
    When sendText("+15555550101", "Nail Spa: hello", "test:1")
    Then GET /api/dev/outbox?to=%2B15555550101 lists it with kind "sms"

  Scenario: Production refuses a fake
    Given NODE_ENV=production and SMS_PROVIDER=fake
    When the providers module loads
    Then it throws "fake SMS provider is not allowed in production"

  Scenario: Fake push reaches the booted Simulator
    Given SIM_PUSH=1
    When sendPush(token, {title, body, route: "/messages"})
    Then "xcrun simctl push booted dev.myhumblecoder.nailspa <payload>" is executed with "route" in the payload
```

**Acceptance criteria**
- [ ] `src/lib/providers/types.ts`: `VerifyProvider {startVerification, checkVerification}`, `SmsProvider {sendText(phone, body, key)}` returning `{ok, optedOut?, error?}`, `PushProvider {sendPush(device, {title, body, route, threadId?, collapseId?})}`, `LlmProvider {complete(purpose, {system, prompt, schema?})}` returning `{text, model, inputTokens, outputTokens}`.
- [ ] `src/lib/providers/index.ts`: `getProviders()` chooses by `SMS_PROVIDER` / `PUSH_PROVIDER` / `LLM_PROVIDER`; default `fake` outside production, real in production; `fake` in production throws. Real implementations are stubs that throw `not configured` until S11.1/S11.6/S7.3.
- [ ] Fakes in `src/lib/providers/fake/`: verify (`000000`), sms, push (optional `simctl` via `SIM_PUSH=1`, child-process call isolated for mocking), llm (deterministic text from input facts, model `fake`).
- [ ] `src/lib/outbox.ts`: ring buffer of 500 on `globalThis`; entries `{at, kind: sms|push|verify, to, body, route?, key?}`.
- [ ] `GET /api/dev/outbox?to=` (JSON), `DELETE /api/dev/outbox`; page `/dev/outbox` (auto-refresh 2 s, plain table). All via `devOnly`.
- [ ] Lint rule (`no-restricted-imports` in `eslint.config.mjs`): `twilio`, `@anthropic-ai/sdk`, `node:http2` only importable from `src/lib/providers/**` and `src/lib/push.ts`.

**Definition of done**
- [ ] Tests written first (red) and passing: `src/lib/providers/index.test.ts`, `src/lib/providers/fake/verify.test.ts`, `src/lib/providers/fake/push.test.ts`, `src/lib/outbox.test.ts`, `src/app/api/dev/outbox/route.test.ts`
- [ ] `pnpm lint && pnpm build && pnpm typecheck && pnpm exec vitest run` green
- [ ] Verified locally: with `SIM_PUSH=1 pnpm dev` and an iPhone Simulator booted, call a throwaway script (`pnpm tsx -e` calling the fake push) and see the banner; open `/dev/outbox` and see the entry
- [ ] Docs updated if behaviour/architecture changed
- [ ] ADR added/superseded if this story makes or changes a decision (see AGENTS.md › Decisions)
- [ ] PR into `develop` reviewed by the reviewer agent

**Files**: create `src/lib/providers/{types,index}.ts`, `src/lib/providers/fake/{verify,sms,push,llm}.ts`, `src/lib/outbox.ts`, `src/app/api/dev/outbox/route.ts`, `src/app/dev/outbox/page.tsx`, tests beside each; modify `eslint.config.mjs`

### S2.3 — Seed, reset and personas
<!-- issue: milestone="M1 Foundation" labels="story,server" depends="S1.1,S2.1" -->

> **Changed by [ADR 0110](adrs/0110-iphone-only-apple-sign-in-no-phone-no-sms.md):** the seed carries no phones that anything reads, Nina starts at `needs_terms`, the dev invite is a name-only link (`toPhone ""`), and block rows are Apple `sub` and email only (S3, S1).

**As a** developer **I want** a deterministic, localhost-only seed with every persona and scenario **so that** any flow can be exercised in seconds from a known state.

**Scenarios**
```gherkin
Feature: Seed
  Scenario: Reset produces the known world
    Given Docker Postgres is running
    When I run "pnpm db:reset"
    Then the seven personas exist with fixed ids
    And Kara holds a BOOKED booking tomorrow at 10:00 relative to the dev clock
    And the console prints "nailspa://i/DEVINVITE0000000000000"

  Scenario: Seed is idempotent
    When I run "pnpm db:seed" twice
    Then row counts are unchanged

  Scenario: Seed refuses a remote URL
    Given DATABASE_URL host is not localhost
    When I run "pnpm db:seed"
    Then it exits non-zero before connecting
```

**Acceptance criteria**
- [ ] `prisma/seed.ts` follows architecture §14.4 exactly: Settings (terms v1 text, Venmo `yoyo-nails`, fake address), 4 services (one 90 min), the 7 personas, tree Yoyo → Kara → Mia, Kara→Nina invite with fixed code `DEVINVITE0000000000000` + an expired invite, Priya's `CONFIRMING` request ("Kara Lee" matched/unanswered, "Jen S." unmatched, deadline +47 h) and a second `WITH_OWNER` request with `facts` + `summary`, bookings (Kara tomorrow 10:00 BOOKED; Mia last week COMPLETED unpaid; Mia two NO_SHOW, `noShowCount 2`, `bookingPaused true`; one CANCELLED; one COMPLETED paid; note: architecture §14.4 also seeds "Kara next week", which would give Kara two upcoming bookings against `maxUpcoming=1`, so it is seeded as a COMPLETED paid visit last month instead), closed days (next Sunday; a 3-day range the week after), threads for Kara and Mia, owner note on Mia, Rae REMOVED with `BlockedIdentity` rows.
- [ ] All dates relative to `todayInStudio(clock.now())`; fixed ids for every row (upsert).
- [ ] Bookings written through `src/lib/booking.ts` helpers so `dayHold` is consistent.
- [ ] `src/lib/blocklist.ts` (ADR 0039) owns normalising and hashing: `identityHmac(kind, value)` with `kind` ∈ `phone | email | apple | google` (HMAC-SHA256 under `IDENTITY_HMAC_KEY`; phone normalised with `membership.normalizePhone`, email with `normalizeEmail`, provider `sub` as given), `candidatesFor({phone?, emails?, apple?, google?})` → `[{kind, valueHmac}]`, and `findBlocked(candidates)` (DB lookup on `@@unique([kind, valueHmac])`). The pure `membership.isBlocked(candidates, blocked)` compares `{kind, valueHmac}` pairs only and never sees plaintext (that contract is being landed in `membership.ts` separately; build on it, don't re-implement). Seed writes Rae's `BlockedIdentity` rows through `identityHmac`; `src/lib/codes.ts`: `newCode()` (128-bit base64url), `hashCode(code)` (sha256 hex).
- [ ] Seed prints a persona table and the dev invite link.

**Definition of done**
- [ ] Tests written first (red) and passing: `src/lib/blocklist.test.ts`, `src/lib/codes.test.ts`, `prisma/seed.db.test.ts` (runs under `pnpm test:db`: reset twice, assert counts and `dayHold` uniqueness)
- [ ] `pnpm lint && pnpm build && pnpm typecheck && pnpm exec vitest run` green, plus `pnpm test:db` green locally
- [ ] Verified locally: `pnpm db:reset`, then `pnpm prisma studio` shows the personas and Kara's tomorrow booking; with `DEV_NOW` set to next month, reset again and dates follow
- [ ] Docs updated if behaviour/architecture changed (local-testing persona table if anything moved)
- [ ] ADR added/superseded if this story makes or changes a decision (see AGENTS.md › Decisions)
- [ ] PR into `develop` reviewed by the reviewer agent

**Files**: create `prisma/seed.ts`, `prisma/seed.db.test.ts`, `src/lib/blocklist.ts`, `src/lib/blocklist.test.ts`, `src/lib/codes.ts`, `src/lib/codes.test.ts`; modify `package.json` (`prisma.seed`)

### S2.4 — Sessions, authorization guards, DTOs, `/me` and dev sign-in
<!-- issue: milestone="M1 Foundation" labels="story,server" depends="S2.1,S2.3" -->

> **Changed by [ADR 0110](adrs/0110-iphone-only-apple-sign-in-no-phone-no-sms.md):** no `needs_phone` stage and no `phoneMasked` in `/me`; the app is the only client (S3, S7).

**As a** client app (web or iOS) **I want** one session model (bearer + cookie), one `/me` with a computed stage, and a dev sign-in as any persona **so that** both clients can render the right screen and every later route has one way to decide access.

**Scenarios**
```gherkin
Feature: Sessions and /me
  Scenario: Dev sign-in as a persona
    Given the seed has run and DEV_AUTH=1
    When I POST /api/dev/signin {"persona":"persona_l1"}
    Then I get 200 {"token": <64 hex>}
    And GET /api/v1/me with "Authorization: Bearer <token>" returns stage "active", role "CLIENT", canInvite true

  Scenario: Newcomer stage
    When I sign in as "persona_newcomer"
    Then GET /api/v1/me returns stage "needs_phone"

  Scenario: Cookie mutation without Origin is refused
    Given a web session in cookie "ns_session"
    When I POST a mutating route without an Origin header equal to APP_URL
    Then the response is 403 {"error":"bad_origin"}

  Scenario: Owner routes are guarded
    Given any route.ts under src/app/api/v1/owner/
    Then every exported handler calls requireOwner (checked by a test)
```

**Acceptance criteria**
- [ ] Already done in the bootstrap commit (out of scope here): sha256 `tokenHash` storage, `hashToken`, `createBearerSession`, `authenticateBearer`, `revokeBearerSession` with tests. This story extends `src/lib/apiAuth.ts` with `authenticate(request)` (bearer first, then cookie `ns_session`, both via `hashToken`), `revokeAllSessions(userId)`, `sessionCookie(token)` → `HttpOnly; Secure; SameSite=Lax; Path=/` (no `Secure` on http://localhost); expired rows rejected and deleted.
- [ ] `src/lib/authz.ts`: `requireSignedIn`, `requireMember` (stage `active`), `requireOwner` (+ role OWNER) returning `Response` (401 `{error:"signed_out"}` / 403 `{error:"forbidden"}`) or the user; cookie-authenticated mutations require `Origin === APP_URL` (403 `bad_origin`).
- [ ] `src/lib/dto.ts`: `meDto(user, settings)` → `{id, name, role, stage, canInvite, termsVersionRequired, phoneMasked, isDemo}`; leak test asserts client DTO keys never include `invitedBy`, `invitedById`, `notes`, `depth`, `noShowCount`, `secretPhrase`, `address`, `addressNote`, `facts`.
- [ ] `GET /api/v1/me` (S), `POST /api/v1/auth/signout` (S; deletes row, clears cookie).
- [ ] `POST /api/dev/signin {persona}` → `{token}` and sets `ns_session`; `GET /api/dev/personas` → `[{id, name, stage}]`; only ids starting `persona_`; 404 outside dev.
- [ ] `GET /api/health` → `{ok:true}` after `SELECT 1`; 503 `{ok:false}` on DB error.
- [ ] `src/app/api/v1/owner/ownerRoutes.test.ts` walks the directory (passes vacuously until owner routes exist).

**Definition of done**
- [ ] Tests written first (red) and passing: `src/lib/apiAuth.test.ts` (extended: cookie path, revoke all), `src/lib/authz.test.ts`, `src/lib/dto.test.ts`, `src/app/api/v1/me/route.test.ts`, `src/app/api/v1/auth/signout/route.test.ts`, `src/app/api/dev/signin/route.test.ts`, `src/app/api/health/route.test.ts`, `src/app/api/v1/owner/ownerRoutes.test.ts`
- [ ] `pnpm lint && pnpm build && pnpm typecheck && pnpm exec vitest run` green
- [ ] Verified locally: `pnpm db:reset && pnpm dev`; for each persona `TOKEN=$(curl -s -X POST localhost:3000/api/dev/signin -H 'content-type: application/json' -d '{"persona":"persona_owner"}' | jq -r .token)` then `curl -H "Authorization: Bearer $TOKEN" localhost:3000/api/v1/me` shows the stage from the persona table; signout then `/me` is 401
- [ ] Docs updated if behaviour/architecture changed
- [ ] ADR added/superseded if this story makes or changes a decision (see AGENTS.md › Decisions)
- [ ] PR into `develop` reviewed by the reviewer agent

**Files**: modify `src/lib/apiAuth.ts`; create `src/lib/authz.ts`, `src/lib/dto.ts`, `src/app/api/v1/me/route.ts`, `src/app/api/v1/auth/signout/route.ts`, `src/app/api/dev/signin/route.ts`, `src/app/api/dev/personas/route.ts`, `src/app/api/health/route.ts`, `src/app/api/v1/owner/ownerRoutes.test.ts`, tests beside each

### S2.5 — Notice ledger, `notify()` and message copy
<!-- issue: milestone="M1 Foundation" labels="story,server" depends="S2.2" -->

> **Changed by [ADR 0110](adrs/0110-iphone-only-apple-sign-in-no-phone-no-sms.md):** `notify()` sends a push plus an in-app record (a system line in the thread); no texts, no text fallbacks, and the `invite`, `removed` and sign-in-linked events are gone (S5a).

**As the** studio **I want** every text and push to go through one idempotent function with the agreed copy **so that** nobody is ever texted twice and every push opens the right screen.

**Scenarios**
```gherkin
Feature: Idempotent sends
  Scenario: The same notice is sent once
    Given notice key "booking-confirm:b1" has not been claimed
    When notify is called twice concurrently for that key
    Then exactly one text reaches the outbox
    And the Notice row has status "sent"

  Scenario: Failed sends leave evidence
    Given the SMS provider returns an error
    When notify runs
    Then the Notice row has status "failed", attempts 1, lastError set

  Scenario: Opted-out numbers get push only
    Given the user has smsOptedOutAt set and one device token
    When notify sends "booking_cancelled_by_owner"
    Then a push is sent and no text

  Scenario: Every push carries a route
    When any event with a push channel is sent
    Then the payload contains a "route" from the route table
```

**Acceptance criteria**
- [ ] `src/lib/notices.ts`: `claim(key, channel)` (insert; P2002 → `null` = skip), `markSent`, `markFailed`, `retryable()` (failed, attempts < 3).
- [ ] `src/lib/copy.ts`: one function per message in ux-design §6.1 (SMS) and §6.2 (push) with typed variables; studio name from Settings; SMS never contains the address except `reminderText`.
- [ ] `src/lib/links.ts`: `link(path)` → `${LINK_BASE}${path}` (dev `nailspa://`, prod `https://<domain>`); `appRoute` constants for `/owner/requests/<id>`, `/owner/calendar/<date>`, `/owner/threads/<clientId>`, `/owner/briefing/<date>`, `/owner/today`, `/bookings/<id>`, `/messages`, `/confirmations/<id>`.
- [ ] `src/lib/notify.ts`: `notify(userId, event, {key})` picks channels per event (table in the file header, from architecture §9 and ux §4.10); skips demo users for owner alerts; returns `{sent|skipped|failed}`.

**Definition of done**
- [ ] Tests written first (red) and passing: `src/lib/notices.test.ts`, `src/lib/copy.test.ts` (no address outside the reminder; every SMS starts with the studio name), `src/lib/links.test.ts`, `src/lib/notify.test.ts`
- [ ] `pnpm lint && pnpm build && pnpm typecheck && pnpm exec vitest run` green
- [ ] Verified locally: a scratch call `pnpm tsx -e "…notify('persona_l1','message_from_owner',{key:'t1'})"` twice → one outbox entry; with `SIM_PUSH=1` the banner appears in the Simulator (tap routing comes in S4.3)
- [ ] Docs updated if behaviour/architecture changed
- [ ] ADR added/superseded if this story makes or changes a decision (see AGENTS.md › Decisions)
- [ ] PR into `develop` reviewed by the reviewer agent

**Files**: create `src/lib/notices.ts`, `src/lib/copy.ts`, `src/lib/links.ts`, `src/lib/notify.ts`, tests beside each

---

## E3 — Sign-in and admission

**Goal:** real people get in with Apple or Google, prove a phone, accept terms; blocked identities can't. **Milestone:** M1 Foundation.

### S3.1 — Identity verification, native sign-in endpoints and rate limits
<!-- issue: milestone="M1 Foundation" labels="story,server" depends="S2.4" -->

> **Changed by [ADR 0110](adrs/0110-iphone-only-apple-sign-in-no-phone-no-sms.md):** Sign in with Apple only: no Google identity, route or `AUTH_GOOGLE_*` (S1). The owner is bootstrapped at sign-in by `OWNER_EMAIL`, or `OWNER_APPLE_SUB` (S3).

**As an** iPhone user **I want** to sign in with Apple or Google **so that** I get a session without the app holding any secret.

**Scenarios**
```gherkin
Feature: Native sign-in
  Scenario: First Apple sign-in creates a pending user
    Given a valid Apple identity token for sub "001.abc" and aud "dev.myhumblecoder.nailspa"
    When I POST /api/v1/auth/apple {"identityToken": ..., "fullName": "Nina Park"}
    Then I get 200 {token, expires, me} with me.stage "needs_phone"
    And an Account(provider "apple", providerAccountId "001.abc") exists

  Scenario: Returning Google user keeps their account
    Given an Account(provider "google", sub "g-1") on Kara
    When I POST /api/v1/auth/google with a token for sub "g-1"
    Then me.id is Kara's id

  Scenario: Blocked identity
    Given BlockedIdentity(kind "apple", hmac(sub)) exists
    When that identity signs in
    Then I get 200 and me.stage "removed" with no new User created

  Scenario: Bad token
    When the token's aud is wrong
    Then I get 401 {"error":"invalid_token"} and the verifier's reason is not echoed

  Scenario: Sign-in rate limit
    Given 30 sign-ins from one IP this hour
    Then the 31st gets 429 {"error":"too_many_attempts"}
```

**Acceptance criteria**
- [ ] `src/lib/identity.ts` generalises `appleToken.ts`: `verifyIdToken(provider, token, {aud, nonce?})` with `jose` JWKS (cached), issuer rules (Apple; Google both forms), `exp`; returns `{provider, sub, email?, emailVerified?}`. JWKS fetch is injectable for tests.
- [ ] `src/lib/signIn.ts`: `signInWithIdentity(identity, {fullName?})` → find Account by `(provider, sub)`, else create PENDING User + Account; keep first non-empty name; never link by email; blocklist check on `sub` and email.
- [ ] `POST /api/v1/auth/apple` (`aud = AUTH_APPLE_BUNDLE_ID`), `POST /api/v1/auth/google` (`aud = AUTH_GOOGLE_IOS_CLIENT_ID`); zod bodies.
- [ ] `src/lib/rateLimit.ts`: `hit(key, limit, windowMs, now)` fixed windows in `RateLimit`; `signin:ip:<ip>` 30/h; IP from first `x-forwarded-for` hop.
- [ ] `appleToken.ts` and its test removed or re-exported from `identity.ts` (no duplicate verifier).

**Definition of done**
- [ ] Tests written first (red) and passing: `src/lib/identity.test.ts` (locally generated JWKS), `src/lib/signIn.test.ts`, `src/lib/rateLimit.test.ts`, `src/app/api/v1/auth/apple/route.test.ts`, `src/app/api/v1/auth/google/route.test.ts`
- [ ] `pnpm lint && pnpm build && pnpm typecheck && pnpm exec vitest run` green
- [ ] Verified locally: with a test-signed token from `src/lib/identity.testkit.ts` and `AUTH_JWKS_OVERRIDE` (dev-only, via `devToolsEnabled()`), `curl` the apple route and get `needs_phone`; real-token check happens in S4.5
- [ ] Docs updated if behaviour/architecture changed
- [ ] ADR added/superseded if this story makes or changes a decision (see AGENTS.md › Decisions)
- [ ] PR into `develop` reviewed by the reviewer agent

**Files**: create `src/lib/identity.ts`, `src/lib/identity.testkit.ts`, `src/lib/signIn.ts`, `src/lib/rateLimit.ts`, `src/app/api/v1/auth/apple/route.ts`, `src/app/api/v1/auth/google/route.ts`, tests beside each; modify/remove `src/lib/appleToken.ts`, `src/lib/appleToken.test.ts`

### S3.2 — Web sign-in with Apple and Google
<!-- issue: milestone="M1 Foundation" labels="story,server,web" depends="S3.1,S5.1" -->

> **Changed by [ADR 0110](adrs/0110-iphone-only-apple-sign-in-no-phone-no-sms.md):** moot: there is no web sign-in and no Google (S1).

**As an** Android or desktop client **I want** "Continue with Apple / Google" on the website **so that** I can join and book without an iPhone.

**Scenarios**
```gherkin
Feature: Web sign-in
  Scenario: Start sets a cross-site-safe state cookie
    When I GET /api/auth/google/start?return=/i/abc
    Then I am redirected 302 to accounts.google.com with response_mode=form_post and a nonce
    And a cookie "ns_oauth" is set HttpOnly; Secure; SameSite=None; Max-Age=600, HMAC-signed with AUTH_SECRET

  Scenario: Callback signs in and returns to where I was
    Given a valid state cookie and a POSTed id_token with the matching nonce
    When Google POSTs to /api/auth/google/callback
    Then ns_session is set (SameSite=Lax) and I get 303 to /i/abc

  Scenario: Tampered or missing state
    When the callback arrives without a valid ns_oauth cookie
    Then I get 303 to /?signin=failed and no session is created
```

**Acceptance criteria**
- [ ] `GET /api/auth/{apple,google}/start?return=<path>`: only same-origin relative `return` paths (else `/`); Apple uses `response_type=code id_token`, `response_mode=form_post`, `scope=name email`, `client_id=AUTH_APPLE_SERVICES_ID`; Google `response_type=id_token`, `client_id=AUTH_GOOGLE_WEB_CLIENT_ID`.
- [ ] `POST /api/auth/{apple,google}/callback`: verify state + nonce, `verifyIdToken`, Apple `user` form field supplies the first name, `signInWithIdentity`, set `ns_session`, clear `ns_oauth`, `303`.
- [ ] `src/lib/oauthState.ts`: sign/verify `{nonce, return, provider, exp}`.
- [ ] Sign-in page buttons (S5.2) link to `start`. Google `form_post` behaviour confirmed against a real Web client in a Vercel preview; if unsupported, fall back to GIS button posting to `/api/v1/auth/google` with `aud=AUTH_GOOGLE_WEB_CLIENT_ID` (record which in architecture §2.2).
- [ ] Rate limit `signin:ip` applies to callbacks.

**Definition of done**
- [ ] Tests written first (red) and passing: `src/lib/oauthState.test.ts`, `src/app/api/auth/apple/start/route.test.ts`, `src/app/api/auth/apple/callback/route.test.ts`, `src/app/api/auth/google/start/route.test.ts`, `src/app/api/auth/google/callback/route.test.ts`
- [ ] `pnpm lint && pnpm build && pnpm typecheck && pnpm exec vitest run` green
- [ ] Verified locally: Safari in the Simulator and desktop browser at `http://localhost:3000` → start redirects with correct params (inspect `Location`); a full round-trip needs real client IDs (owner supplies Debug IDs; else verified on preview and noted in the PR)
- [ ] Docs updated if behaviour/architecture changed
- [ ] ADR added/superseded if this story makes or changes a decision (see AGENTS.md › Decisions)
- [ ] PR into `develop` reviewed by the reviewer agent

**Files**: create `src/lib/oauthState.ts`, `src/app/api/auth/{apple,google}/{start,callback}/route.ts`, tests beside each

### S3.3 — Phone verification, owner bootstrap and account linking
<!-- issue: milestone="M1 Foundation" labels="story,server" depends="S3.1,S2.2" -->

> **Changed by [ADR 0110](adrs/0110-iphone-only-apple-sign-in-no-phone-no-sms.md):** superseded: no phone step, no verification code, no account linking. `phone/start`, `phone/check` and `accountLink.ts` are deleted, and the owner is bootstrapped by `OWNER_EMAIL` (S3).

**As a** newly signed-in person **I want** to confirm my mobile number with a code **so that** the studio knows who I am, and my second sign-in method joins my existing account.

**Scenarios**
```gherkin
Feature: Phone verification
  Scenario: Same answer for every number
    When I POST /api/v1/phone/start {"phone":"+15555550104"}
    Then I get 200 {"sent":true}
    And the same body for a number already in use or blocked

  Scenario: Verify with the fake code
    Given I am Nina at stage needs_phone
    When I POST /api/v1/phone/check {"phone":"+15555550104","code":"000000","name":"Nina Park"}
    Then I get 200 and me.stage is "needs_terms"

  Scenario: Owner bootstrap
    Given no OWNER exists and OWNER_PHONE="+15555550100"
    When a pending user verifies +15555550100
    Then they become OWNER, ACTIVE, depth 0, joinedVia OWNER_BOOTSTRAP

  Scenario: Second provider links to the member
    Given Kara is ACTIVE with phone +15555550101
    And a fresh empty PENDING user signed in with Google
    When that user verifies +15555550101
    Then the Google Account moves to Kara, the empty user is deleted, and the response carries a new token for Kara

  Scenario: Blocked phone
    When a user verifies Rae's phone
    Then me.stage is "removed"

  Scenario: Code sends are rate limited
    Given 5 sends for this user in the last hour
    Then the 6th gets 429 {"error":"too_many_codes"}
```

**Acceptance criteria**
- [ ] `POST /api/v1/phone/start {phone}` (S): E.164 via `membership.normalizePhone` (US only), 400 `bad_phone` for malformed input only; limits `phone-start:user` 5/h 10/day, `phone-start:phone:<hmac>` 5/day, `phone-start:ip` 20/day → identical 429.
- [ ] `POST /api/v1/phone/check {phone, code, name}` (S): wrong code → 400 `{error:"bad_code"}`; expired → 400 `{error:"code_expired"}`; on success: blocklist check (phone) → REMOVED-style stage; owner bootstrap; linking per architecture §2.4 (only an empty user merges; returns `{token, me}` when re-issued); a phone on another non-empty ACTIVE user with no link possible → 409 `{error:"phone_in_use", message}` (ux §6.3 copy).
- [ ] Sets `phone`, `phoneVerifiedAt`, `name` (trimmed, 1–60 chars).
- [ ] `src/lib/phone.ts`: `maskPhone()` only (normalisation lives in `membership.ts`).

**Definition of done**
- [ ] Tests written first (red) and passing: `src/lib/phone.test.ts`, `src/lib/accountLink.test.ts`, `src/app/api/v1/phone/start/route.test.ts` (identical bodies), `src/app/api/v1/phone/check/route.test.ts`
- [ ] `pnpm lint && pnpm build && pnpm typecheck && pnpm exec vitest run` green
- [ ] Verified locally: sign in as `persona_newcomer`, `curl` phone/start for `+15555550104` → verify entry in `/dev/outbox`; phone/check with `000000` → `/me` = `needs_terms`; reset, then dev-create an empty user and verify `+15555550101` → `/me` returns Kara
- [ ] Docs updated if behaviour/architecture changed
- [ ] ADR added/superseded if this story makes or changes a decision (see AGENTS.md › Decisions)
- [ ] PR into `develop` reviewed by the reviewer agent

**Files**: create `src/lib/phone.ts`, `src/lib/accountLink.ts`, `src/app/api/v1/phone/start/route.ts`, `src/app/api/v1/phone/check/route.ts`, tests beside each

### S3.4 — Terms acceptance and re-acceptance
<!-- issue: milestone="M1 Foundation" labels="story,server" depends="S2.4" -->

> **Changed by [ADR 0110](adrs/0110-iphone-only-apple-sign-in-no-phone-no-sms.md):** terms no longer require a verified phone, and the terms screen asks for a name (required, prefilled) when Apple gave none; redeem never writes the name (S3, I2).

**As the** studio **I want** everyone to accept the current studio + platform terms, and accept again when they change **so that** acceptance time and version are on record.

**Scenarios**
```gherkin
Feature: Terms
  Scenario: Accept the current version
    Given Nina is at needs_terms and Settings.termsVersion is 1
    When I POST /api/v1/terms/accept {"version":1}
    Then termsVersion 1 and termsAcceptedAt are stored
    And me.stage is "needs_door"

  Scenario: Stale version
    When I POST {"version":0}
    Then I get 409 {"error":"terms_changed"} with the current version

  Scenario: New version re-asks an active member
    Given Kara accepted version 1
    When the owner saves new studio terms (version 2)
    Then Kara's me.stage is "needs_terms" and member-only routes return 403 until she accepts
```

**Acceptance criteria**
- [ ] `GET /api/v1/terms` (S) → `{version, studioTerms, platformTermsUrl: "/terms", privacyUrl: "/privacy"}`.
- [ ] `POST /api/v1/terms/accept {version}` (S); requires `phoneVerifiedAt`; 409 `terms_changed` on mismatch.
- [ ] `requireMember` relies on `admissionStage()` so a stale version blocks member routes (test with a booking route stub).

**Definition of done**
- [ ] Tests written first (red) and passing: `src/app/api/v1/terms/route.test.ts`, `src/app/api/v1/terms/accept/route.test.ts`, extend `src/lib/authz.test.ts`
- [ ] `pnpm lint && pnpm build && pnpm typecheck && pnpm exec vitest run` green
- [ ] Verified locally: as Nina after phone check, `GET /api/v1/terms` then accept → `/me` = `needs_door`; `psql` bump `Settings.termsVersion` to 2 → Kara's `/me` = `needs_terms`
- [ ] Docs updated if behaviour/architecture changed
- [ ] ADR added/superseded if this story makes or changes a decision (see AGENTS.md › Decisions)
- [ ] PR into `develop` reviewed by the reviewer agent

**Files**: create `src/app/api/v1/terms/route.ts`, `src/app/api/v1/terms/accept/route.ts`, tests beside each; modify `src/lib/authz.test.ts`

---

## E4 — iOS app shell

**Goal:** one SwiftUI app that renders what `/me` says, signs in as any persona in Debug, routes links and pushes, and is tested in CI and on the local stack. **Milestone:** M1 Foundation.

### S4.1 — XcodeGen project, config, theme, API client and iOS CI
<!-- issue: milestone="M1 Foundation" labels="story,ios,infra" depends="" -->

**As an** iOS engineer **I want** a generated project with per-configuration base URL, theme tokens, a bearer API client and CI **so that** every later screen starts from the same foundations.

**Scenarios**
```gherkin
Feature: iOS project
  Scenario: Debug talks to localhost
    Given a Debug build
    Then AppConfig.apiBaseURL is "http://localhost:3000"
    And the built Info.plist contains NSAllowsLocalNetworking and the "nailspa" URL scheme

  Scenario: Release carries no dev keys
    Given a Release simulator build in ios.yml
    Then the built Info.plist has no NSAppTransportSecurity and no "nailspa" scheme
    And the binary strings do not contain "/api/dev/"

  Scenario: 401 clears the token
    Given the API returns 401
    When APIClient handles the response
    Then TokenStore is empty and AppState signs out
```

**Acceptance criteria**
- [ ] `ios/project.yml`: target `NailSpa` (iOS 17, `TARGETED_DEVICE_FAMILY: "1"`, bundle `dev.myhumblecoder.nailspa`, team `S84D3BXRYL`), `NailSpaTests`, `NailSpaUITests`; configs Debug/Release with `API_BASE_URL`, `APS_ENVIRONMENT`; Debug-only `postBuildScripts` running `ios/scripts/debug-plist.sh` (PlistBuddy: ATS local networking + `nailspa` scheme).
- [ ] `Info.plist` has `NSApiBaseURL = $(API_BASE_URL)`; `NailSpa.entitlements` with `aps-environment = $(APS_ENVIRONMENT)` and Sign in with Apple.
- [ ] `AppConfig.swift` (`-APIBaseURL` launch-arg override in DEBUG), `Theme.swift` + asset catalog colours for every ux §2.1 token (Any/Dark), `TokenStore.swift` (Keychain, `AfterFirstUnlockThisDeviceOnly`), `APIClient.swift` (bearer only, JSON, `{error,message}` decoding into `APIError`, 401 clears token), `Models/APIModels.swift` (`Me`, `Stage` enum with an `unknown` fallback).
- [ ] `scripts/ios-test.sh unit` per AGENTS.md (first available iPhone by UDID).
- [ ] `.github/workflows/ios.yml` (`macos-26`, paths inverse of ci.yml): xcodegen, unit tests, Release simulator build + the three checks above.
- [ ] `.gitignore` covers `ios/*.xcodeproj`.

**Definition of done**
- [ ] Tests written first (red) and passing: `ios/NailSpaTests/AppConfigTests.swift`, `ios/NailSpaTests/APIClientTests.swift` (stub `URLProtocol`: decoding, error body, 401), `ios/NailSpaTests/StageDecodingTests.swift`, `ios/NailSpaTests/ThemeTests.swift` (every token resolves)
- [ ] `scripts/ios-test.sh unit` green
- [ ] Verified locally: `cd ios && xcodegen generate && open NailSpa.xcodeproj`, run Debug on an iPhone Simulator → placeholder screen renders in light and dark (Settings → Developer → Dark Appearance); `GET /api/health` call from the app logs `ok`
- [ ] Docs updated if behaviour/architecture changed
- [ ] ADR added/superseded if this story makes or changes a decision (see AGENTS.md › Decisions)
- [ ] PR into `develop` reviewed by the reviewer agent

**Files**: create `ios/project.yml`, `ios/NailSpa/{App.swift,Info.plist,NailSpa.entitlements}`, `ios/NailSpa/Config/AppConfig.swift`, `ios/NailSpa/Theme/Theme.swift`, `ios/NailSpa/Assets.xcassets/**`, `ios/NailSpa/Networking/{APIClient,TokenStore}.swift`, `ios/NailSpa/Models/APIModels.swift`, `ios/scripts/debug-plist.sh`, `ios/NailSpaTests/*.swift`, `ios/NailSpaUITests/.gitkeep`, `scripts/ios-test.sh`, `.github/workflows/ios.yml`; modify `.gitignore`

### S4.2 — Root view by stage, DEBUG persona picker and the UI-test harness
<!-- issue: milestone="M1 Foundation" labels="story,ios" depends="S4.1,S2.4" -->

> **Changed by [ADR 0110](adrs/0110-iphone-only-apple-sign-in-no-phone-no-sms.md):** no Verify phone screen and no Google placeholder: `persona_newcomer` lands on Terms (I1, I2).

**As a** developer **I want** the app to show the screen for my stage and role, and a Debug-only "sign in as…" list **so that** every persona can be exercised in the Simulator in two taps.

**Scenarios**
```gherkin
Feature: Stage routing
  Scenario Outline: Persona lands on the right root
    Given the local stack is seeded
    When the app launches with "-UITestPersona <persona>"
    Then I see "<screen>"
    Examples:
      | persona           | screen                                    |
      | persona_owner     | owner tabs Today, Calendar, People, Messages, Settings |
      | persona_l1        | client tabs Visit, Messages, Invite, Account |
      | persona_l2        | client tabs Visit, Messages, Account (no Invite) |
      | persona_requester | "Thanks, Priya." request-sent screen      |
      | persona_newcomer  | Verify phone screen                        |
      | persona_removed   | "She isn't able to take new clients right now." |

  Scenario: Persona picker is Debug only
    Given a Release build
    Then the sign-in screen has no "Developer: sign in as…" section
```

**Acceptance criteria**
- [ ] `State/AppState.swift` (`@Observable`, holds `me`, `refresh()`, `signOut()`), `Views/RootView.swift` switches on `me.stage` then `me.role`; `StageScreen.swift` pure mapping `(stage, role, canInvite) → Screen` with `unknown` → sign-in.
- [ ] Tab shells per ADR 0064/0065 (ux-design §3.3/§3.4) with placeholder roots (Visit/Messages/Invite/Account; Today/Calendar/People/Messages/Settings); Invite tab absent when `canInvite == false`.
- [ ] `Views/Onboarding/SignInView.swift` with Apple/Google placeholders and `#if DEBUG` `PersonaPickerView` (`GET /api/dev/personas`, `POST /api/dev/signin`); `-UITestPersona <id>` signs in at launch (DEBUG only).
- [ ] Neutral screen (`ClosedView`) shared by `removed` and `request_declined`, copy from ux §5.
- [ ] `scripts/ios-test.sh ui` implemented per architecture §14.8 (Docker up, `pnpm db:reset`, `pnpm dev` with `DEV_AUTH=1`, wait for `/api/health`, run `NailSpaUITests`, stop server).

**Definition of done**
- [ ] Tests written first (red) and passing: `ios/NailSpaTests/StageScreenTests.swift`, `ios/NailSpaUITests/PersonaLaunchUITests.swift`
- [ ] `scripts/ios-test.sh unit` and `scripts/ios-test.sh ui` green
- [ ] Verified locally: run Debug in the Simulator, pick each persona from the picker; Account → Developer → Sign out returns to the picker
- [ ] Docs updated if behaviour/architecture changed (local-testing §2 tab names)
- [ ] ADR added/superseded if this story makes or changes a decision (see AGENTS.md › Decisions)
- [ ] PR into `develop` reviewed by the reviewer agent

**Files**: create `ios/NailSpa/State/AppState.swift`, `ios/NailSpa/Views/RootView.swift`, `ios/NailSpa/Views/StageScreen.swift`, `ios/NailSpa/Views/Onboarding/{SignInView,PersonaPickerView,ClosedView}.swift`, `ios/NailSpa/Views/Owner/OwnerTabs.swift`, `ios/NailSpa/Views/Client/ClientTabs.swift`, `ios/NailSpaTests/StageScreenTests.swift`, `ios/NailSpaUITests/PersonaLaunchUITests.swift`; modify `scripts/ios-test.sh`, `docs/local-testing.md`

### S4.3 — Router: deep links, push taps and `sim-push.sh`
<!-- issue: milestone="M1 Foundation" labels="story,ios" depends="S4.2" -->

> **Changed by [ADR 0110](adrs/0110-iphone-only-apple-sign-in-no-phone-no-sms.md):** no `/m/<id>` links; the only universal link is `/i/<code>` (W1).

**As a** user **I want** a link or notification tap to open the matching screen **so that** I never hunt for what the text or push was about.

**Scenarios**
```gherkin
Feature: Routing
  Scenario: Invite link parsed from both forms
    When the Router parses "nailspa://i/DEVINVITE0000000000000" or "https://nailspa.example/i/DEVINVITE0000000000000"
    Then the route is .invite(code: "DEVINVITE0000000000000")

  Scenario: Push tap opens the owner request
    Given I am signed in as Yoyo
    When I tap a push whose payload route is "/owner/requests/req_seed_withowner"
    Then People › Requests › that card is shown

  Scenario: Route arrives while signed out
    Given I am signed out
    When a route arrives
    Then it is held and applied after sign-in reaches stage active

  Scenario: Unknown route
    When the route is "/nope"
    Then Home is shown
```

**Acceptance criteria**
- [ ] `Navigation/Router.swift`: `parse(url:)` and `parse(path:)` → `AppRoute` covering every route in architecture §9 plus `/i/<code>`, `/m/<id>`, `/owner/today`; pending-route queue; per-tab `NavigationPath` selection.
- [ ] `Navigation/NotificationDelegate.swift`: `UNUserNotificationCenterDelegate` set at launch; `didReceive` hands `route` to `Router`; `willPresent` shows banners in foreground.
- [ ] `.onOpenURL` wired in `App.swift`.
- [ ] Missing target → tab root + one-line banner (ux §4.10), driven by a 404 from the detail fetch.
- [ ] `scripts/sim-push.sh <route> <title> <body>` writes an APNs payload with `route` and runs `xcrun simctl push booted dev.myhumblecoder.nailspa`.

**Definition of done**
- [ ] Tests written first (red) and passing: `ios/NailSpaTests/RouterTests.swift` (both URL forms, every route, unknown, pending queue), `ios/NailSpaUITests/PushRouteUITests.swift` (script pushes before launch; skips if no booted sim)
- [ ] `scripts/ios-test.sh unit` and `scripts/ios-test.sh ui` green
- [ ] Verified locally: as Yoyo, `scripts/sim-push.sh /owner/requests/req_seed_withowner "New request" "Priya Shah — 1 of 2 confirmed"` → tap opens the People tab (card screen arrives in S7.7; until then the placeholder for that route); `xcrun simctl openurl booted nailspa://messages` opens Messages
- [ ] Docs updated if behaviour/architecture changed
- [ ] ADR added/superseded if this story makes or changes a decision (see AGENTS.md › Decisions)
- [ ] PR into `develop` reviewed by the reviewer agent

**Files**: create `ios/NailSpa/Navigation/{Router,AppRoute,NotificationDelegate}.swift`, `ios/NailSpaTests/RouterTests.swift`, `ios/NailSpaUITests/PushRouteUITests.swift`, `scripts/sim-push.sh`; modify `ios/NailSpa/App.swift`, `ios/NailSpa/Views/RootView.swift`

### S4.4 — iOS onboarding: phone and terms
<!-- issue: milestone="M1 Foundation" labels="story,ios" depends="S4.2,S3.3,S3.4" -->

> **Changed by [ADR 0110](adrs/0110-iphone-only-apple-sign-in-no-phone-no-sms.md):** no phone step: onboarding is terms only, with a name field when `me.name` is null; PhoneFlow and PhoneView are deleted (I2).

**As a** new person **I want** to enter my name and number, type the code and accept the terms **so that** I can get in.

**Scenarios**
```gherkin
Feature: iOS onboarding
  Scenario: Nina verifies and accepts
    Given I launch with "-UITestPersona persona_newcomer"
    When I enter name "Nina Park" and "555 555 0104" and tap "Send code"
    And I enter "000000"
    Then I see the Terms screen
    When I tap "I agree"
    Then I see the Request to join screen

  Scenario: Wrong code
    When I enter "111111"
    Then I see "That code didn't work. Check the text and try again."

  Scenario: Re-accept new terms
    Given Kara's terms version is behind
    When she opens the app
    Then the Terms screen stands in front of her tabs
```

**Acceptance criteria**
- [ ] `Views/Onboarding/PhoneView.swift`: name + `.telephoneNumber` field, then 6-digit `.oneTimeCode` field; "Send a new one" after 30 s; error copy from ux §6.3 keyed by `error` code (`bad_code`, `code_expired`, `too_many_codes`, `phone_in_use`).
- [ ] If `phone/check` returns a new `token` (account link), TokenStore is replaced and `me` refreshed.
- [ ] `Views/Onboarding/TermsView.swift`: studio terms text, links to `/terms` and `/privacy`, single "I agree"; `terms_changed` reloads.
- [ ] `Formatting/PhoneFormatter.swift` (US display + E.164).

**Definition of done**
- [ ] Tests written first (red) and passing: `ios/NailSpaTests/PhoneFormatterTests.swift`, `ios/NailSpaTests/OnboardingErrorCopyTests.swift`, `ios/NailSpaUITests/OnboardingUITests.swift`
- [ ] `scripts/ios-test.sh unit` and `scripts/ios-test.sh ui` green
- [ ] Verified locally: `pnpm db:reset`, Simulator → picker → Nina → number `+1 555 555 0104` → code `000000` (also visible in `/dev/outbox`) → I agree → Request to join placeholder
- [ ] Docs updated if behaviour/architecture changed
- [ ] ADR added/superseded if this story makes or changes a decision (see AGENTS.md › Decisions)
- [ ] PR into `develop` reviewed by the reviewer agent

**Files**: create `ios/NailSpa/Views/Onboarding/{PhoneView,TermsView}.swift`, `ios/NailSpa/Formatting/PhoneFormatter.swift`, `ios/NailSpa/Copy/ErrorCopy.swift`, tests named above

### S4.5 — Real Sign in with Apple and Google on iOS
<!-- issue: milestone="M1 Foundation" labels="story,ios" depends="S4.2,S3.1" -->

> **Changed by [ADR 0110](adrs/0110-iphone-only-apple-sign-in-no-phone-no-sms.md):** Sign in with Apple only; no Google button or SDK (I1).

**As an** iPhone user **I want** "Continue with Apple" and "Continue with Google" **so that** I sign in with an account I already have.

**Scenarios**
```gherkin
Feature: Native sign-in
  Scenario: Apple first, Google beside it
    Then the sign-in screen shows Sign in with Apple above Continue with Google

  Scenario: Apple sends a name only once
    Given Apple returns fullName "Nina Park"
    Then the app posts identityToken and fullName to /api/v1/auth/apple
    And on later sign-ins posts fullName only if Apple supplies one

  Scenario: Cancelled sign-in
    When the user cancels the Apple sheet
    Then no error banner is shown
```

**Acceptance criteria**
- [ ] `project.yml` adds package `GoogleSignIn-iOS`; `GIDClientID` and the reversed-client-ID URL scheme via build settings (`GOOGLE_IOS_CLIENT_ID` per config, empty allowed — Google button hidden when empty).
- [ ] `Auth/AppleSignIn.swift` (`ASAuthorizationAppleIDProvider`, keeps the `authorizationCode` in memory for S12.3), `Auth/GoogleSignIn.swift`; both post to the server and store the token.
- [ ] `Auth/SignInRequestBuilder.swift` pure request building (tested).

**Definition of done**
- [ ] Tests written first (red) and passing: `ios/NailSpaTests/SignInRequestBuilderTests.swift`
- [ ] `scripts/ios-test.sh unit` and `scripts/ios-test.sh ui` green (persona flows unaffected)
- [ ] Verified locally: Simulator signed in to a sandbox Apple ID → Sign in with Apple → server logs a new PENDING user → app shows Verify phone; with the Debug Google client ID set, same with Google. If IDs are not yet available, say so in the PR; the persona path is unchanged
- [ ] Docs updated if behaviour/architecture changed
- [ ] ADR added/superseded if this story makes or changes a decision (see AGENTS.md › Decisions)
- [ ] PR into `develop` reviewed by the reviewer agent

**Files**: create `ios/NailSpa/Auth/{AppleSignIn,GoogleSignIn,SignInRequestBuilder}.swift`, `ios/NailSpaTests/SignInRequestBuilderTests.swift`; modify `ios/project.yml`, `ios/NailSpa/Info.plist`, `ios/NailSpa/Views/Onboarding/SignInView.swift`

---

## E5 — Website shell

**Goal:** a mobile-first website with the UX tokens and our own components, which routes by stage. **Milestone:** M1 Foundation.

### S5.1 — Tailwind tokens, layout and base components
<!-- issue: milestone="M1 Foundation" labels="story,web" depends="S1.1" -->

**As a** web client **I want** the site to look and read like the app **so that** it feels like the same studio on any phone.

**Scenarios**
```gherkin
Feature: Web shell
  Scenario: Tokens drive both themes
    Given prefers-color-scheme is dark
    Then --color-bg is #1A1517 and body uses bg-bg

  Scenario: Accessible primary button
    When I render <Button>Book</Button>
    Then it is a native <button> at least 44px tall with a 2px accent focus ring
```

**Acceptance criteria**
- [ ] `src/app/globals.css`: every ux §2.1 token as a CSS custom property (light on `:root`, dark under `@media (prefers-color-scheme: dark)`), mapped with Tailwind 4 `@theme` (`bg-bg`, `bg-card`, `text-ink`, `text-secondary`, `bg-accent`, `text-on-accent`, …); type scale and radius from §2.2–2.3; tabular nums utility.
- [ ] `src/app/layout.tsx`: `system-ui` stack, max width 480 centred, 16 px gutter, `<html lang="en">`, metadata from Settings studio name.
- [ ] `src/components/`: `Button` (primary/secondary/text/danger), `Field` (label + input + error), `Card`, `Banner` (info/error/offline), `BottomNav` (mobile) / top nav ≥ 768 px, `Screen` (title + content). No shadcn, no component kit.
- [ ] Icon set: `lucide-react` (only icons used are imported).

**Definition of done**
- [ ] Tests written first (red) and passing: `src/components/Button.test.tsx`, `src/components/Field.test.tsx`, `src/components/BottomNav.test.tsx`, `src/app/globals.test.ts` (every ux token present in both themes)
- [ ] `pnpm lint && pnpm build && pnpm typecheck && pnpm exec vitest run` green
- [ ] Verified locally: `pnpm dev`, open `http://localhost:3000` in Safari inside the iPhone Simulator and in desktop Chrome at 375 px and 1024 px, light and dark
- [ ] Docs updated if behaviour/architecture changed
- [ ] ADR added/superseded if this story makes or changes a decision (see AGENTS.md › Decisions)
- [ ] PR into `develop` reviewed by the reviewer agent

**Files**: modify `src/app/globals.css` (create if absent), modify the placeholder `src/app/layout.tsx` and `src/app/page.tsx` (from S1.1); create `src/components/{Button,Field,Card,Banner,BottomNav,Screen}.tsx` with tests, `src/app/globals.test.ts`; modify `package.json`

### S5.2 — Web onboarding, stage routing and the `/dev` persona page
<!-- issue: milestone="M1 Foundation" labels="story,web" depends="S5.1,S2.4,S3.3,S3.4" -->

> **Changed by [ADR 0110](adrs/0110-iphone-only-apple-sign-in-no-phone-no-sms.md):** moot: the website is the landing page, the legal pages, `/i/[code]` ("Get the app") and the AASA file only (W1).

**As a** web user **I want** the site to take me to sign-in, phone, terms, the join screen or home depending on where I am **so that** the website works like the app.

**Scenarios**
```gherkin
Feature: Web stage routing
  Scenario: Newcomer goes to phone
    Given I signed in as Nina at /dev
    When I open /
    Then I am redirected to /welcome/phone

  Scenario: Owner on the web
    Given I signed in as Yoyo at /dev
    When I open /
    Then I see "Open the app on your iPhone"

  Scenario: Removed person
    Given I signed in as Rae
    Then every page shows the neutral closed screen with "Sign out"
```

**Acceptance criteria**
- [ ] `src/lib/webStage.ts`: pure `pathForStage(stage, role, path)` → redirect target or null (covers `/i/*` and `/m/*` exceptions); used by a server helper `requireStagePage()` in each page.
- [ ] Pages: `/` (signed out: Sign in with Apple/Google links to S3.2 start routes; active client: Home placeholder), `/welcome/phone`, `/welcome/terms`, `/join` placeholder, `/closed`, `/owner-app`.
- [ ] `/dev` page (dev only): persona list → `POST /api/dev/signin` → redirect `/`.
- [ ] `src/lib/webApi.ts`: client-side `api(path, init)` same-origin fetch with JSON + error mapping; mutations rely on the browser's Origin header.
- [ ] Copy from ux §6.3 for phone errors; `autocomplete="tel"` and `"one-time-code"`.

**Definition of done**
- [ ] Tests written first (red) and passing: `src/lib/webStage.test.ts`, `src/app/welcome/phone/PhoneForm.test.tsx`, `src/app/welcome/terms/TermsForm.test.tsx`
- [ ] `pnpm lint && pnpm build && pnpm typecheck && pnpm exec vitest run` green
- [ ] Verified locally: Simulator Safari → `http://localhost:3000/dev` → Nina → phone `+15555550104` → `000000` → I agree → `/join`; repeat as Yoyo (owner-app screen), Rae (closed), Kara (home)
- [ ] Docs updated if behaviour/architecture changed
- [ ] ADR added/superseded if this story makes or changes a decision (see AGENTS.md › Decisions)
- [ ] PR into `develop` reviewed by the reviewer agent

**Files**: create `src/lib/webStage.ts`, `src/lib/webApi.ts`, `src/lib/webSession.ts`, `src/app/page.tsx`, `src/app/welcome/phone/{page,PhoneForm}.tsx`, `src/app/welcome/terms/{page,TermsForm}.tsx`, `src/app/join/page.tsx`, `src/app/closed/page.tsx`, `src/app/owner-app/page.tsx`, `src/app/dev/page.tsx`, tests named above

---

## E6 — Invites

**Goal:** Door 1. A member who may invite sends a single-use, 7-day, number-bound link; the friend lands at depth + 1. **Milestone:** M2 Membership.

### S6.1 — Invite API: create, list, revoke, preview, redeem
<!-- issue: milestone="M2 Membership" labels="story,server" depends="S2.4,S2.5,S3.3,S3.4" -->

> **Changed by [ADR 0110](adrs/0110-iphone-only-apple-sign-in-no-phone-no-sms.md):** an invite is a single-use link: `POST /invites {name}` (a `phone` key is ignored), nothing is texted, the first redeemer wins with no phone match, `inviteeName` stays only the inviter's label (no name-at-redeem), and Yoyo gets a "New member: Lee, via Kara" push (S2).

**As a** level-1 member (or Yoyo) **I want** to invite a friend by name and mobile number **so that** only that person, on that number, can join through my link.

**Scenarios**
```gherkin
Feature: Invites
  Scenario: Kara invites a friend
    Given I am Kara (depth 1)
    When I POST /api/v1/invites {"name":"Lee Wong","phone":"+15555550107"}
    Then I get 201 {invite: {id, name, state:"sent", expiresAt}, link}
    And the outbox has a text to +15555550107 containing the link
    And only sha256(code) is stored

  Scenario: Email-only invites are not accepted
    When I POST {"name":"Lee","email":"lee@example.com"}
    Then I get 400 {"error":"phone_required"}

  Scenario: Level-2 cannot invite
    Given I am Mia (depth 2)
    When I POST /api/v1/invites
    Then I get 403 {"error":"cannot_invite"}

  Scenario: An active member redeeming an invite sent to their number changes nothing
    Given Mia is ACTIVE at depth 2 and Yoyo created an invite to Mia's number
    When Mia POSTs /api/v1/invites/redeem with that code
    Then the response is 200 with her current stage "active"
    And Mia's depth, invitedById, joinedVia and admittedAt are unchanged
    And the invite is still unused

  Scenario: Nina redeems the dev invite
    Given Nina verified +15555550104 and accepted terms
    When she POSTs /api/v1/invites/redeem {"code":"DEVINVITE0000000000000"}
    Then she is ACTIVE, depth 2, invitedBy Kara, joinedVia INVITE

  Scenario: Forwarded link
    Given the invite was sent to +15555550104
    When a user verified on +15555550109 redeems it
    Then I get 403 {"error":"invite_not_valid"} and nothing changes

  Scenario: Inviting an existing client looks like any invite
    Given I am Kara
    When I POST /api/v1/invites {"name":"Mia Chen","phone":"+15555550102"}
    Then I get the same 201 body shape as for a new person
    And the outbox has no text to +15555550102

  Scenario Outline: Preview reveals only validity
    When I POST /api/v1/invites/preview {"code":"<code>"}
    Then I get 200 {"valid":false} and no other field
    Examples:
      | code                  |
      | bogus                 |
      | <the expired invite>  |
      | <a used invite>       |
      | <a revoked invite>    |

  Scenario: Preview of a usable code
    When I POST /api/v1/invites/preview {"code":"DEVINVITE0000000000000"}
    Then I get 200 {"valid":true,"inviterFirstName":"Kara"} and no other field
```

**Acceptance criteria**
- [ ] `src/lib/invites.ts`: `createInvite(inviter, {name, phone}, now)` (uses `canInvite`, `newCode`, `hashCode`, `expiresAt = now + inviteTtlDays`), `redeemInvite(user, code, now)` (one conditional `updateMany`; depth from `inviteeDepth()`; `toPhone` must equal verified phone; phone + terms required; the conditional update also requires the redeemer `status = PENDING` — an ACTIVE redeemer gets a no-op `200 {stage}`, the invite stays unused, and depth/`invitedById`/`joinedVia`/`admittedAt` are untouched); a REMOVED or DELETED redeemer gets the neutral `403 invite_not_valid`. Implement as one interactive transaction: claim the invite (`usedAt IS NULL`, not revoked/expired) and update the user `WHERE status = PENDING`, rolling back if either affects 0 rows — a single `updateMany` cannot check both rows. `invites.db.test.ts` covers both conditions under concurrency, `inviteListState(invite, now)` → `sent|joined|expired|revoked` built on `membership.inviteState` (extend that function for `revokedAt` rather than re-implementing).
- [ ] Routes: `POST/GET /api/v1/invites` (C), `DELETE /api/v1/invites/[id]` (C, own unused only; other → 404), `POST /api/v1/invites/preview` (—, rate `invite-preview:ip` 30/h), `POST /api/v1/invites/redeem` (S).
- [ ] Body schema is `{name, phone}`; phone required, US E.164 (owner decision: no email invites).
- [ ] Preview returns only `{valid: boolean, inviterFirstName?}` (ADR 0037): `inviterFirstName` only when `valid`; expired, used, revoked and unknown codes are all `{valid:false}` with identical bodies (test compares them byte-for-byte). No `state` field.
- [ ] Redeem failures — expired, used, revoked, unknown, or `toPhone` ≠ the verified phone — are all one `403 {error:"invite_not_valid"}`; clients show the one generic copy (ux §4.1). A different number is therefore only discovered after phone verification and looks like any other unusable link.
- [ ] Invitee already an ACTIVE member (phone match) → the same `201` body as any invite (an invite row is created and listed as `sent`), but **no text is sent** (ADR 0037; ux Q6 closed). No `already_member` error exists.
- [ ] Rate limit `invites:create:user` 10/day → 429.
- [ ] Text via `notify` with key `invite:<id>`; the response returns `link` once (for the share sheet).

**Definition of done**
- [ ] Tests written first (red) and passing: `src/lib/invites.test.ts`, `src/app/api/v1/invites/route.test.ts`, `src/app/api/v1/invites/[id]/route.test.ts`, `src/app/api/v1/invites/preview/route.test.ts`, `src/app/api/v1/invites/redeem/route.test.ts`, plus `src/lib/invites.db.test.ts` (two concurrent redemptions, one wins)
- [ ] `pnpm lint && pnpm build && pnpm typecheck && pnpm exec vitest run` green (+ `pnpm test:db`)
- [ ] Verified locally: as Kara via `curl` create an invite → link in `/dev/outbox`; as Nina (after phone `000000` + terms) redeem `DEVINVITE0000000000000` → `/me` stage `active`, `canInvite` false
- [ ] Docs updated if behaviour/architecture changed (PRD §4.2 still says "or email": noted in the PR for the owner)
- [ ] ADR added/superseded if this story makes or changes a decision (see AGENTS.md › Decisions)
- [ ] PR into `develop` reviewed by the reviewer agent

**Files**: create `src/lib/invites.ts`, `src/app/api/v1/invites/route.ts`, `src/app/api/v1/invites/[id]/route.ts`, `src/app/api/v1/invites/preview/route.ts`, `src/app/api/v1/invites/redeem/route.ts`, tests beside each, `src/lib/invites.db.test.ts`

### S6.2 — Web invite landing and "Invite a friend"
<!-- issue: milestone="M2 Membership" labels="story,web" depends="S6.1,S5.2" -->

> **Changed by [ADR 0110](adrs/0110-iphone-only-apple-sign-in-no-phone-no-sms.md):** moot except `/i/[code]`, which says "Get the app"; no web invite form (W1).

**As a** friend who got a text **I want** the link to explain who invited me and walk me through sign-in **so that** I land ready to book.

**Scenarios**
```gherkin
Feature: Web invite
  Scenario: Landing
    When I open /i/DEVINVITE0000000000000 signed out
    Then I see "Kara invited you to book with Yoyo." and Apple/Google buttons
    And a short-lived cookie "ns_invite" holds the code

  Scenario: Code redeemed after terms
    Given I signed in as Nina at /dev with ns_invite set
    When I finish phone and terms
    Then the site redeems the invite and shows "Welcome! You can book now."

  Scenario Outline: Unhappy landings all look the same
    When I open /i/<code>
    Then I see "This invite link isn't working. Ask your friend to send you a new one."
    Examples:
      | code      |
      | expired   |
      | used      |
      | revoked   |
      | bogus     |

  Scenario: Different number is found only after verification
    Given I opened a valid invite sent to another number and verified my own phone
    When the site redeems it
    Then I see "This invite link isn't working. Ask your friend to send you a new one."

  Scenario: Level-2 has no invite page
    Given I am Mia
    When I open /invite
    Then I get the 404 page
```

**Acceptance criteria**
- [ ] `/i/[code]` server page calls preview logic directly (no HTTP hop), sets `ns_invite` (HttpOnly, Lax, 1 h), copy from ux §4.1; already-member → redirect `/`.
- [ ] After terms (`/welcome/terms` success) and on `/` load with `ns_invite`, POST redeem; map `invite_not_valid` to the one generic ux §4.1 copy; clear cookie on any terminal outcome.
- [ ] `/invite` (level-1 + owner): form name + phone, list of my invites with state and Revoke; on success show the link with a Copy/Share button (`navigator.share` when available). Inviting an existing client shows "Invite sent" like any other.

**Definition of done**
- [ ] Tests written first (red) and passing: `src/app/i/[code]/InviteLanding.test.tsx`, `src/app/invite/InviteForm.test.tsx`, `src/lib/webInvite.test.ts` (cookie + redeem orchestration)
- [ ] `pnpm lint && pnpm build && pnpm typecheck && pnpm exec vitest run` green
- [ ] Verified locally: `pnpm db:reset`; Simulator Safari → `localhost:3000/i/DEVINVITE0000000000000` → `/dev` Nina → phone `000000` → terms → welcome; as Kara `/invite` → new invite text in `/dev/outbox`; as Mia `/invite` → 404
- [ ] Docs updated if behaviour/architecture changed
- [ ] ADR added/superseded if this story makes or changes a decision (see AGENTS.md › Decisions)
- [ ] PR into `develop` reviewed by the reviewer agent

**Files**: create `src/app/i/[code]/{page,InviteLanding}.tsx`, `src/app/invite/{page,InviteForm}.tsx`, `src/lib/webInvite.ts`, tests named above; modify `src/app/welcome/terms/TermsForm.tsx`, `src/app/page.tsx`

### S6.3 — iOS invites: accept via link and the Invite tab
<!-- issue: milestone="M2 Membership" labels="story,ios" depends="S6.1,S4.3,S4.4" -->

> **Changed by [ADR 0110](adrs/0110-iphone-only-apple-sign-in-no-phone-no-sms.md):** the Invite tab is a name field, Create link, then the share sheet; no phone field and no texts, and a stranger who opens the link first is admitted (I3, #140 rework).

**As an** iPhone user **I want** an invite link to open the app and carry me through onboarding, and as Kara an Invite tab **so that** joining and inviting are one flow each.

**Scenarios**
```gherkin
Feature: iOS invite
  Scenario: Newcomer onboarding through the dev invite (smoke)
    Given I launch with "-UITestPersona persona_newcomer"
    When the app opens "nailspa://i/DEVINVITE0000000000000"
    Then I see "Kara invited you to book with Yoyo."
    When I verify "555 555 0104" with "000000" and tap "I agree"
    Then I see "Welcome! You can book now." and the Visit tab

  Scenario: Kara creates an invite (smoke)
    Given I launch as "persona_l1"
    When I open Invite, enter "Lee Wong" and "555 555 0107" and tap "Send invite"
    Then I see "Invite sent" and a Share button
```

**Acceptance criteria**
- [ ] `Router` `.invite(code)` stores the code in `AppState.pendingInviteCode`; landing view calls preview; after `stage` reaches `needs_door` (or on `active` already-member) the app redeems, then refreshes `me`.
- [ ] `Views/Client/InviteView.swift`: form (name, phone), list (sent/joined/expired), swipe to revoke, `ShareLink` with the returned link.
- [ ] Owner reuses the same view from People "+" (wired in S8.2).
- [ ] Errors keyed by code: `phone_required`, `invite_not_valid` ("This invite link isn't working. Ask your friend to send you a new one.", the same copy the landing shows for `{valid:false}`), `too_many_attempts`. There is no `already_member` error: inviting an existing client shows "Invite sent".

**Definition of done**
- [ ] Tests written first (red) and passing: `ios/NailSpaTests/InviteFlowStateTests.swift` (held code through stages), `ios/NailSpaUITests/InviteAcceptUITests.swift`, `ios/NailSpaUITests/InviteCreateUITests.swift`
- [ ] `scripts/ios-test.sh unit` and `scripts/ios-test.sh ui` green
- [ ] Verified locally: `pnpm db:reset`; Simulator → Nina via picker → `xcrun simctl openurl booted nailspa://i/DEVINVITE0000000000000` → phone `000000` → I agree → Visit tab; switch to Kara → Invite tab → send → text in `/dev/outbox`; open that `nailspa://i/…` link from the outbox with a fresh persona to see the generic "isn't working" copy after phone verification
- [ ] Docs updated if behaviour/architecture changed
- [ ] ADR added/superseded if this story makes or changes a decision (see AGENTS.md › Decisions)
- [ ] PR into `develop` reviewed by the reviewer agent

**Files**: create `ios/NailSpa/Views/Onboarding/InviteLandingView.swift`, `ios/NailSpa/Views/Client/InviteView.swift`, `ios/NailSpa/State/InviteFlow.swift`, tests named above; modify `ios/NailSpa/State/AppState.swift`, `ios/NailSpa/Navigation/Router.swift`, `ios/NailSpa/Models/APIModels.swift`

---

## E7 — Join requests and vouching

**Goal:** Door 2. A stranger with the phrase names two members; the app asks them, builds a facts-first card, and Yoyo decides. No response ever reveals a match. **Milestone:** M2 Membership.

### S7.1 — Join request submission and member name matching
<!-- issue: milestone="M2 Membership" labels="story,server" depends="S2.5,S3.1,S3.4" -->

> **Changed by [ADR 0110](adrs/0110-iphone-only-apple-sign-in-no-phone-no-sms.md):** member asks are pushes with an in-app card, not texts; requesters need no verified phone; the existing limits stay (S5a).

**As a** signed-in, verified stranger **I want** to ask to join with the phrase and two people who know me **so that** Yoyo can consider me, without the site ever telling me whether the phrase or names were right.

**Scenarios**
```gherkin
Feature: Join request
  Scenario: Right phrase, matched member
    Given I am Nina at needs_door
    When I POST /api/v1/join-request {"phrase":" BabyCakes ","name":"Nina Park","knownMembers":["Kara Lee","Jen S."]}
    Then I get 202 {"stage":"request_pending"}
    And a CONFIRMING request exists with deadline now+48h
    And JoinConfirmation rows: "Kara Lee" → Kara, "Jen S." → null
    And the outbox has one text to Kara with a /m/<confirmationId> link

  Scenario: Wrong phrase is filtered silently
    When I POST with phrase "letmein"
    Then I get the identical 202 body
    And the request is FILTERED and nobody is texted

  Scenario: Blocked identity
    Given my phone is on the block list
    Then I get the identical 202 body and the request is FILTERED

  Scenario: Two names for one member
    When both names resolve to Kara
    Then Kara is asked once

  Scenario Outline: Name matching
    Then match("<typed>") against active members gives "<result>"
    Examples:
      | typed       | result           |
      | kara lee    | Kara Lee (exact) |
      | Kara L.     | Kara Lee (first + last initial) |
      | Karra Lee   | Kara Lee (Levenshtein 1) |
      | Kat         | none (two members tie: no match, no model) |
      | Jen S.      | none             |
```

**Acceptance criteria**
- [ ] `src/lib/nameMatch.ts` pure (ADR 0048), built on `membership.matchMember`/`nameSimilarity`: adds first+last-initial, a nickname table (`src/lib/nicknames.ts`) and the result `{kind:"match", id} | {kind:"none", reason: "no_candidate"|"tie"}` — **code only**, a tie is no match, no model call (ADR 0048); only ACTIVE members, owner excluded. Extend `membership.ts` in place if its matcher needs a change.
- [ ] A tie is stored as an unmatched confirmation (`memberId = null`); the card later shows "No member found for '…'" exactly as for no candidate.
- [ ] `src/lib/joinRequests.ts`: `submitJoinRequest(user, body, now)`; phrase checked with `membership.phraseMatches`; blocklist check on phone, accounts; one request per user (`requesterId @unique` → still 202).
- [ ] `POST /api/v1/join-request` (S, stage `needs_door`; other stages → 202 no-op); zod: phrase 1–60, name 2–60, two non-empty, distinct names → 400 `{error:"same_names"}` / `{error:"missing_fields"}` only.
- [ ] Rate limit `join-request:ip:<ip>` 5/day → still the same 202, request FILTERED (architecture §8.1, ADR 0037). No visible lockout: the "Too many tries" screen in ux §4.2 is not built.
- [ ] Member ask via `notify` key `vouch-ask:<confirmationId>` (SMS + push route `/confirmations/<id>`), copy ux §6.1.
- [ ] Response body and timing identical across outcomes, including rate-limited ones (test compares bodies byte-for-byte). FILTERED requests never text a member and never reach Yoyo.

**Definition of done**
- [ ] Tests written first (red) and passing: `src/lib/nameMatch.test.ts`, `src/lib/joinRequests.test.ts`, `src/app/api/v1/join-request/route.test.ts`
- [ ] `pnpm lint && pnpm build && pnpm typecheck && pnpm exec vitest run` green
- [ ] Verified locally: `pnpm db:reset`; as Nina (phone `000000`, terms) `curl` join-request with `babycakes`, "Kara Lee", "Jen S." → 202, outbox text to `+15555550101`; reset, repeat with `letmein` → same 202, empty outbox
- [ ] Docs updated if behaviour/architecture changed
- [ ] ADR added/superseded if this story makes or changes a decision (see AGENTS.md › Decisions)
- [ ] PR into `develop` reviewed by the reviewer agent

**Files**: create `src/lib/nameMatch.ts`, `src/lib/nicknames.ts`, `src/lib/joinRequests.ts`, `src/app/api/v1/join-request/route.ts`, tests beside each

### S7.2 — Vouch confirmations API
<!-- issue: milestone="M2 Membership" labels="story,server" depends="S7.1" -->

**As a** member who was named **I want** to answer "Do you know them?" with an optional note **so that** Yoyo has my word without anyone else seeing it.

**Scenarios**
```gherkin
Feature: Confirmations
  Scenario: Kara answers yes
    Given Kara has an open confirmation for Priya
    When she POSTs /api/v1/confirmations/<id> {"answer":"YES","note":"Gym friend, lovely."}
    Then the row has answer YES and respondedAt

  Scenario: Only the matched member may answer
    When Mia POSTs to Kara's confirmation id
    Then she gets 404

  Scenario: Last answer moves the request to Yoyo
    Given every matched confirmation is answered
    Then the request becomes WITH_OWNER and the card build is triggered

  Scenario: Already sorted
    Given the request was decided or its deadline passed
    When Kara opens the confirmation
    Then GET returns {"state":"closed"}
```

**Acceptance criteria**
- [ ] `GET /api/v1/confirmations` (C) → my open asks `[{id, requesterName, askedAt}]` (requester name as typed only; never the other named member, phrase, or match confidence).
- [ ] `GET /api/v1/confirmations/[id]` (C) → `{id, requesterName, state: open|answered|closed}`; `POST` `{answer: YES|NO, note?: ≤280}`; scope `memberId = caller` (else 404); answering twice → 409 `{error:"already_answered"}`.
- [ ] `src/lib/joinRequests.ts` `maybeHandToOwner(requestId, now)`: when every non-null-member confirmation has an answer, `CONFIRMING → WITH_OWNER` (conditional update), then `buildRequestCard` (S7.3 hook; a no-op stub until then).

**Definition of done**
- [ ] Tests written first (red) and passing: `src/app/api/v1/confirmations/route.test.ts`, `src/app/api/v1/confirmations/[id]/route.test.ts`, extend `src/lib/joinRequests.test.ts`
- [ ] `pnpm lint && pnpm build && pnpm typecheck && pnpm exec vitest run` green
- [ ] Verified locally: `pnpm db:reset`; as Kara `GET /api/v1/confirmations` shows Priya; POST YES → Priya's request becomes `WITH_OWNER` (`pnpm prisma studio`); as Mia the same id → 404
- [ ] Docs updated if behaviour/architecture changed
- [ ] ADR added/superseded if this story makes or changes a decision (see AGENTS.md › Decisions)
- [ ] PR into `develop` reviewed by the reviewer agent

**Files**: create `src/app/api/v1/confirmations/route.ts`, `src/app/api/v1/confirmations/[id]/route.ts`, tests beside each; modify `src/lib/joinRequests.ts`, `src/lib/joinRequests.test.ts`, `src/lib/dto.ts`

### S7.3 — AI wrapper, monthly cost ceiling and the request card
<!-- issue: milestone="M2 Membership" labels="story,server" depends="S7.2,S2.2" -->

> **Changed by [ADR 0111](adrs/0111-deterministic-only-no-ai.md):** there is no model. The card summary is a template over the facts (ux-design §6.4); no `ai.ts`, Anthropic provider, ceiling, `RATES`, `AiUsage` writes or `owner/ai-usage` route.

**As** Yoyo **I want** one card per request with the facts and a short AI summary that can't add anything **so that** I decide without texting anyone, and AI spend can't run away.

**Scenarios**
```gherkin
Feature: Request card
  Scenario: Facts first
    Given Kara answered YES with a note and "Jen S." matched nobody
    When the card is built
    Then facts lists Kara Lee: YES "Gym friend, lovely." and "Jen S.": no member found
    And summary is written over those facts only
    And the owner gets push "New request" with route /owner/requests/<id>

  Scenario: Ceiling spent
    Given AiUsage this rolling 30 days prices above AI_MONTHLY_CEILING_USD
    When the card is built
    Then summary comes from the template and no model call is made

  Scenario: Unknown model is priced at the dearest rate
    Given LLM_MODEL is "claude-new-unknown"
    Then rates() returns the fallback (dearest) rate and warns once

  Scenario: Off-schema model output is discarded
    Given the model returns text that fails the output schema
    Then the template summary is stored
```

**Acceptance criteria**
- [ ] Add `@anthropic-ai/sdk`; `src/lib/providers/anthropic.ts` real LLM provider (only file importing the SDK).
- [ ] `src/lib/ai.ts`: `RATES` table (default `claude-haiku-5-5` present — tested), `rates(model)`, `monthSpendUsd(now)`, `withinCeiling(now)`, `writeCardSummary(facts)`, `writeBriefing(facts)` (used in S11.4); every call writes `AiUsage {purpose, model, tokens}`; any failure → template.
- [ ] Data minimisation (ADR 0010): inputs are names, answers, notes **from members**, counts — never phone, email, address, owner notes (test asserts the provider mock's input).
- [ ] `src/lib/requestCard.ts` (ADR 0053): `computeFacts(request)` using `membership.requestWarnings` (per named person: matched/answer/note/silence; similar names among `BlockedIdentity.name` and REMOVED users by Levenshtein ≤ 2 — block-list *hits* never appear because those requests are FILTERED and never reach Yoyo), `templateSummary(facts)`, `buildRequestCard(id, now)` stores `facts`, `summary`, sets `ownerNotifiedAt`, notifies owner (key `request-card:<id>`).
- [ ] `GET /api/v1/owner/ai-usage` → `{monthToDateUsd, ceilingUsd, calls}` (requireOwner).
- [ ] No model call anywhere in name matching (ADR 0048); `ai.ts` has no member-choosing function.

**Definition of done**
- [ ] Tests written first (red) and passing: `src/lib/ai.test.ts`, `src/lib/requestCard.test.ts`, `src/lib/providers/anthropic.test.ts` (SDK mocked), `src/app/api/v1/owner/ai-usage/route.test.ts`
- [ ] `pnpm lint && pnpm build && pnpm typecheck && pnpm exec vitest run` green
- [ ] Verified locally: `pnpm db:reset`; as Kara answer Priya's confirmation YES → `/dev/outbox` has the owner push "New request — 1 of 2 confirmed"; card `summary` is the fake provider's deterministic text; set `AI_MONTHLY_CEILING_USD=0` and repeat → template summary, no new `AiUsage` row. Optional: `LLM_PROVIDER=anthropic` with a key, note the result in the PR
- [ ] Docs updated if behaviour/architecture changed
- [ ] ADR added/superseded if this story makes or changes a decision (see AGENTS.md › Decisions)
- [ ] PR into `develop` reviewed by the reviewer agent

**Files**: create `src/lib/ai.ts`, `src/lib/providers/anthropic.ts`, `src/lib/requestCard.ts`, `src/app/api/v1/owner/ai-usage/route.ts`, tests beside each; modify `src/lib/providers/index.ts`, `src/lib/joinRequests.ts`, `package.json`

### S7.4 — Owner requests API and decisions
<!-- issue: milestone="M2 Membership" labels="story,server" depends="S7.3" -->

> **Changed by [ADR 0110](adrs/0110-iphone-only-apple-sign-in-no-phone-no-sms.md):** approve and decline are pushes (with the in-app record for an approved member), not texts; no phone on the card (S5a, S7).

**As** Yoyo **I want** to list cards and approve or decline **so that** I alone decide who joins.

**Scenarios**
```gherkin
Feature: Owner decisions
  Scenario: Approve
    Given Priya's request is WITH_OWNER and Kara was the first member to confirm YES
    When Yoyo POSTs /api/v1/owner/requests/<id>/decision {"decision":"approve"}
    Then Priya is ACTIVE, depth 2, joinedVia REQUEST, invitedById Kara
    And Priya gets the "welcome!" text

  Scenario: Approve with no YES
    Given nobody confirmed YES
    When Yoyo approves
    Then invitedById is null and joinedVia REQUEST

  Scenario: Decline
    When Yoyo declines
    Then the request is DECLINED and Priya's me.stage is "request_declined"
    And she gets the neutral text

  Scenario: Already decided
    When Yoyo decides again
    Then she gets 409 {"error":"already_decided"}

  Scenario: A request still CONFIRMING cannot be decided
    Given Priya's seeded request is CONFIRMING
    When Yoyo POSTs /api/v1/owner/requests/<id>/decision {"decision":"approve"}
    Then she gets 409 {"error":"not_ready"} and nothing changes

  Scenario: Clients cannot see cards
    When Kara GETs /api/v1/owner/requests
    Then she gets 403
```

**Acceptance criteria**
- [ ] `GET /api/v1/owner/requests?status=with_owner|decided|confirming` → cards `{id, name, phoneMasked, createdAt, status, confirmedCount, namedCount, warningsCount}`; decided list limited to the last 30 days.
- [ ] `GET /api/v1/owner/requests/[id]` → `{…, phone, facts, summary, summaryIsAi}`; FILTERED requests are never returned (404).
- [ ] `POST /api/v1/owner/requests/[id]/decision {decision: approve|decline}` (unknown keys rejected): conditional update from `WITH_OWNER` only (ADR 0003; a `CONFIRMING` request → 409 `not_ready`, a decided one → 409 `already_decided`); approve sets `status ACTIVE`, `depth = REQUEST_DEPTH`, `joinedVia REQUEST`, `admittedAt`; decision is the owner's only.
- [ ] `invitedById` = the member whose YES `respondedAt` is earliest (null if no YES), `joinedVia REQUEST` (ADR 0070). The owner UI shows "via request (confirmed by Kara Lee)".
- [ ] FILTERED requests never appear in any owner list or count; decline takes no `block` option.
- [ ] Texts via `notify` keys `request-approved:<id>`, `request-declined:<id>`.

**Definition of done**
- [ ] Tests written first (red) and passing: `src/app/api/v1/owner/requests/route.test.ts`, `src/app/api/v1/owner/requests/[id]/route.test.ts`, `src/app/api/v1/owner/requests/[id]/decision/route.test.ts`; `ownerRoutes.test.ts` covers the new files
- [ ] `pnpm lint && pnpm build && pnpm typecheck && pnpm exec vitest run` green
- [ ] Verified locally: `pnpm db:reset`; as Yoyo list → the seeded `WITH_OWNER` card; approve → as that requester `/me` = `active`; welcome text in `/dev/outbox`
- [ ] Docs updated if behaviour/architecture changed
- [ ] ADR added/superseded if this story makes or changes a decision (see AGENTS.md › Decisions)
- [ ] PR into `develop` reviewed by the reviewer agent

**Files**: create `src/app/api/v1/owner/requests/route.ts`, `src/app/api/v1/owner/requests/[id]/route.ts`, `src/app/api/v1/owner/requests/[id]/decision/route.ts`, tests beside each; modify `src/lib/joinRequests.ts`, `src/lib/dto.ts`

### S7.5 — Web: request to join, request status and the vouch page
<!-- issue: milestone="M2 Membership" labels="story,web" depends="S7.1,S7.2,S5.2" -->

> **Changed by [ADR 0110](adrs/0110-iphone-only-apple-sign-in-no-phone-no-sms.md):** moot: no web request page (W1).

**As a** web user **I want** the join form, the "request sent" screen and the "Does she know you?" page **so that** Door 2 works without the app.

**Scenarios**
```gherkin
Feature: Web join
  Scenario: Same screen whatever happened
    Given I am Nina at /join
    When I submit any phrase and two names
    Then I see "Thanks, Nina." and "Sent <date>" at /join/sent

  Scenario: Validation only for empties and duplicates
    When I enter the same name twice
    Then I see an inline error and nothing is sent

  Scenario: Kara answers from the text link
    Given I open /m/<confirmationId> signed in as Kara
    When I choose "Yes, we know each other" and tap Send
    Then I see "Thanks — that helps Yoyo a lot."

  Scenario: Someone else opens Kara's link
    Given I am signed in as Mia
    When I open /m/<Kara's confirmationId>
    Then I see "Thanks — this one's already been sorted."
```

**Acceptance criteria**
- [ ] `/join` form per ux §4.2 (`autocomplete="off"` on member fields, no suggestions); success → `/join/sent`; `request_pending` stage always renders `/join/sent`; `request_declined` → `/closed`.
- [ ] `/m/[id]`: signed out → sign-in then return; 404 from API renders the "already sorted" copy (no hint of ownership).
- [ ] Active clients with open asks see a "Quick question" card at the top of home linking to `/m/[id]`.

**Definition of done**
- [ ] Tests written first (red) and passing: `src/app/join/JoinForm.test.tsx`, `src/app/m/[id]/VouchForm.test.tsx`
- [ ] `pnpm lint && pnpm build && pnpm typecheck && pnpm exec vitest run` green
- [ ] Verified locally: `pnpm db:reset`; Simulator Safari `/dev` → Nina → phone/terms → `/join` → submit → `/join/sent`; `/dev` → Kara → open the `/m/…` path from the outbox text (swap `nailspa://` for `http://localhost:3000/`) → Yes → thanks
- [ ] Docs updated if behaviour/architecture changed
- [ ] ADR added/superseded if this story makes or changes a decision (see AGENTS.md › Decisions)
- [ ] PR into `develop` reviewed by the reviewer agent

**Files**: create `src/app/join/{page,JoinForm}.tsx`, `src/app/join/sent/page.tsx`, `src/app/m/[id]/{page,VouchForm}.tsx`, `src/components/VouchCard.tsx`, tests named above; modify `src/app/page.tsx`

### S7.6 — iOS client: request to join, pending status and the vouch card
<!-- issue: milestone="M2 Membership" labels="story,ios" depends="S7.1,S7.2,S4.4" -->

> **Changed by [ADR 0110](adrs/0110-iphone-only-apple-sign-in-no-phone-no-sms.md):** no phone step before the join form, and no `/m/<id>` links; the vouch card opens from the push or Visit only (I2).

**As an** iPhone user **I want** to request to join and to answer vouch questions in the app **so that** Door 2 works natively.

**Scenarios**
```gherkin
Feature: iOS join and vouch
  Scenario: Requester sees pending (smoke)
    Given I launch as "persona_requester"
    Then I see "Thanks, Priya." and "Your request is in."

  Scenario: Nina requests to join
    Given I launch as "persona_newcomer" and finish phone and terms
    When I fill the phrase and two names and tap "Send request"
    Then I see the request-sent screen

  Scenario: Kara answers a vouch (smoke)
    Given I launch as "persona_l1"
    Then the Visit tab shows "Quick question" for Priya
    When I choose "Yes, we know each other" and tap Send
    Then I see "Thanks — that helps Yoyo a lot." and the card disappears

  Scenario: Push tap opens the confirmation
    When I tap a push with route "/confirmations/<id>"
    Then the confirmation screen is shown
```

**Acceptance criteria**
- [ ] `Views/Onboarding/JoinRequestView.swift`, `RequestSentView.swift` (copy ux §4.2), names fields with `.autocorrectionDisabled()` and no `textContentType`.
- [ ] `Views/Client/VouchCardView.swift` at top of Visit; `Views/Client/ConfirmationView.swift` for `.confirmation(id)` route and `/m/<id>` links.
- [ ] Client-side validation only for empty and identical names.

**Definition of done**
- [ ] Tests written first (red) and passing: `ios/NailSpaTests/JoinFormValidationTests.swift`, `ios/NailSpaUITests/RequestPendingUITests.swift`, `ios/NailSpaUITests/VouchUITests.swift`
- [ ] `scripts/ios-test.sh unit` and `scripts/ios-test.sh ui` green
- [ ] Verified locally: `pnpm db:reset`; Simulator → Priya → pending screen; → Kara → answer Priya → `/dev/outbox` shows owner "New request" push (with `SIM_PUSH=1`, banner appears); `scripts/sim-push.sh /confirmations/<id> "Quick question" "Does Kara Lee know you?"` as Kara opens the screen
- [ ] Docs updated if behaviour/architecture changed
- [ ] ADR added/superseded if this story makes or changes a decision (see AGENTS.md › Decisions)
- [ ] PR into `develop` reviewed by the reviewer agent

**Files**: create `ios/NailSpa/Views/Onboarding/{JoinRequestView,RequestSentView}.swift`, `ios/NailSpa/Views/Client/{VouchCardView,ConfirmationView}.swift`, tests named above; modify `ios/NailSpa/Navigation/Router.swift`, `ios/NailSpa/Models/APIModels.swift`

### S7.7 — iOS owner: Requests list and request card
<!-- issue: milestone="M2 Membership" labels="story,ios" depends="S7.4,S4.3" -->

> **Changed by [ADR 0110](adrs/0110-iphone-only-apple-sign-in-no-phone-no-sms.md):** no phone on the request card; the decline confirm says they'll see a polite message in the app, not a text (S7).

**As** Yoyo **I want** People › Requests with a card I can approve or decline **so that** joining needs one tap from me.

**Scenarios**
```gherkin
Feature: Owner request card
  Scenario: Owner approves a card (smoke)
    Given I launch as "persona_owner"
    When I open People › Requests and the seeded card
    Then I see each named person's row, warnings, and "Summary (written by AI)"
    When I tap Approve and confirm
    Then the card moves to Decided

  Scenario: Decline confirmation copy
    When I tap Decline
    Then I see "Decline <name>? They'll get a polite text. They won't be told why."

  Scenario: Push for a decided request
    When I tap a push for a request that was already decided
    Then I land on Requests with the banner "That request has already been decided."
```

**Acceptance criteria**
- [ ] `Views/Owner/PeopleView.swift` segmented Clients · Requests (Clients placeholder until S8.2), badge = pending count on the People tab.
- [ ] `Views/Owner/RequestCardView.swift` per ux §4.6: rows ✓/✗/–/? with text (never colour alone), warnings with icon + "Warning:" VoiceOver prefix, summary labelled as AI (or "Summary" when template), Approve/Decline with confirm dialogs, shown only on `WITH_OWNER` cards (a `CONFIRMING` card is read-only, ADR 0003); the approve dialog reads "Approve <name>? They'll join via request (confirmed by Kara Lee) and can book right away." ("They'll join via request and can book right away." with no YES).
- [ ] Route `/owner/requests/<id>` opens the card.
- [ ] No "Also block this number" toggle and no "Refused automatically" count (out of scope).

**Definition of done**
- [ ] Tests written first (red) and passing: `ios/NailSpaTests/RequestCardRowTests.swift` (facts JSON → rows), `ios/NailSpaUITests/OwnerApprovesUITests.swift`
- [ ] `scripts/ios-test.sh unit` and `scripts/ios-test.sh ui` green
- [ ] Verified locally: `pnpm db:reset`; Simulator → Yoyo → People › Requests → card → Approve; switch persona to that requester → Visit tab; `scripts/sim-push.sh /owner/requests/<decided id> …` → banner
- [ ] Docs updated if behaviour/architecture changed
- [ ] ADR added/superseded if this story makes or changes a decision (see AGENTS.md › Decisions)
- [ ] PR into `develop` reviewed by the reviewer agent

**Files**: create `ios/NailSpa/Views/Owner/{PeopleView,RequestsListView,RequestCardView}.swift`, `ios/NailSpa/Models/RequestFacts.swift`, tests named above; modify `ios/NailSpa/Views/Owner/OwnerTabs.swift`, `ios/NailSpa/Navigation/Router.swift`

---

## E8 — Clients, notes and removal

**Goal:** Yoyo sees her people, keeps private notes, and can remove and block anyone, permanently. **Milestone:** M2 Membership.

### S8.1 — Owner clients API: list, detail, tree, notes, remove + block, clear pause
<!-- issue: milestone="M2 Membership" labels="story,server" depends="S2.4,S2.5,S2.3" -->

> **Changed by [ADR 0110](adrs/0110-iphone-only-apple-sign-in-no-phone-no-sms.md):** removal blocks the Apple `sub` and email only and sends nothing (the stage screen is the record); no phones in owner DTOs or client search (S1, S5a, S7).

**As** Yoyo **I want** client lists and details with private notes, and a remove that blocks for good **so that** I know who's who and can keep unsafe people out.

**Scenarios**
```gherkin
Feature: Clients
  Scenario: Client detail is owner-only
    When Yoyo GETs /api/v1/owner/clients/persona_l2
    Then she sees Mia's phone, invitedBy Kara, notes, bookings, noShowCount 2, bookingPaused true
    And Kara GETting the same path gets 403

  Scenario: Remove and block
    When Yoyo POSTs /api/v1/owner/clients/persona_l2/remove
    Then Mia is REMOVED with removedAt
    And her upcoming bookings are CANCELLED by SYSTEM with dayHold null
    And her sessions and device tokens are deleted
    And BlockedIdentity rows exist for her phone, account emails and provider subs
    And she gets the neutral "account has been closed" text
    And Kara (who invited her) is unchanged

  Scenario: Removed member signs in again
    When Mia's Google identity signs in
    Then me.stage is "removed"

  Scenario: Clear pause
    When Yoyo POSTs /api/v1/owner/clients/persona_l2/clear-pause
    Then noShowCount is 0 and bookingPaused is false
```

**Acceptance criteria**
- [ ] `GET /api/v1/owner/clients?q=&sort=name|last_visit` → active list + collapsed `removed` list; `GET /api/v1/owner/clients/[id]` → header (name, level label "Friend"/"Friend of {inviter}"/"via request (confirmed by {inviter})", phone, member since), next visit, notes, invitedBy, invitees, history, `noShowCount`, `bookingPaused`, request vouchers if `joinedVia REQUEST` (ADR 0070).
- [ ] `GET /api/v1/owner/tree` → nested by `invitedById` `{id, name, depth, joinedVia, status, children}`; `depth` is the stored `User.depth`, not the nesting level (an approved requester confirmed by a depth-2 member nests three deep but shows depth 2, ADR 0070).
- [ ] Notes: `POST /api/v1/owner/clients/[id]/notes {body}`, `PATCH/DELETE /api/v1/owner/notes/[id]` (1–2000 chars).
- [ ] `src/lib/removal.ts` `removeClient(id, now)` in one transaction as architecture §5.5; cancellations via `src/lib/booking.ts`; owner cannot remove herself (400 `cannot_remove_owner`).
- [ ] `POST /api/v1/owner/clients/[id]/clear-pause` resets **both** `noShowCount = 0` and `bookingPaused = false` (ADR 0006). `applyNoShow`'s comment in `booking.ts` ("Clearing a pause doesn't reset the count") is corrected in this PR, with a test.
- [ ] Every handler calls `requireOwner` (owner route test passes).

**Definition of done**
- [ ] Tests written first (red) and passing: `src/lib/removal.test.ts`, `src/app/api/v1/owner/clients/route.test.ts`, `src/app/api/v1/owner/clients/[id]/route.test.ts`, `src/app/api/v1/owner/clients/[id]/notes/route.test.ts`, `src/app/api/v1/owner/notes/[id]/route.test.ts`, `src/app/api/v1/owner/clients/[id]/remove/route.test.ts`, `src/app/api/v1/owner/clients/[id]/clear-pause/route.test.ts`, `src/app/api/v1/owner/tree/route.test.ts`
- [ ] `pnpm lint && pnpm build && pnpm typecheck && pnpm exec vitest run` green
- [ ] Verified locally: `pnpm db:reset`; as Yoyo `curl` remove Mia → neutral text in `/dev/outbox`; `POST /api/dev/signin {"persona":"persona_l2"}` → `/me` stage `removed`; as Kara `/me` unchanged
- [ ] Docs updated if behaviour/architecture changed
- [ ] ADR added/superseded if this story makes or changes a decision (see AGENTS.md › Decisions)
- [ ] PR into `develop` reviewed by the reviewer agent

**Files**: modify `src/lib/booking.ts`, `src/lib/booking.test.ts` (clear-pause rule); create `src/lib/removal.ts`, `src/app/api/v1/owner/clients/route.ts`, `src/app/api/v1/owner/clients/[id]/route.ts`, `src/app/api/v1/owner/clients/[id]/notes/route.ts`, `src/app/api/v1/owner/notes/[id]/route.ts`, `src/app/api/v1/owner/clients/[id]/remove/route.ts`, `src/app/api/v1/owner/clients/[id]/clear-pause/route.ts`, `src/app/api/v1/owner/tree/route.ts`, tests beside each; modify `src/lib/dto.ts`

### S8.2 — iOS owner: People › Clients, detail, notes and Remove
<!-- issue: milestone="M2 Membership" labels="story,ios" depends="S8.1,S7.7,S6.3" -->

> **Changed by [ADR 0110](adrs/0110-iphone-only-apple-sign-in-no-phone-no-sms.md):** no phone on client detail; the remove sheet says the app shows a neutral note, not a text (S7).

**As** Yoyo **I want** to browse clients, keep notes, invite a level-1 friend and remove someone with clear consequences **so that** managing people is calm and deliberate.

**Scenarios**
```gherkin
Feature: Owner clients
  Scenario: Removed user sees the neutral screen (smoke)
    Given I launch as "persona_owner"
    When I open People › Clients › Mia Chen › Remove client
    Then the sheet lists her cancelled visit, the neutral text, the block, "Kara Lee (who invited them) isn't affected."
    When I tap "Remove and block"
    Then Mia moves to the Removed section
    And launching as "persona_l2" shows "She isn't able to take new clients right now."

  Scenario: Private note
    When I add a note "Allergic to acetone" on Kara
    Then it shows under "Private notes — Only you can see this"

  Scenario: Owner invites a level-1 friend
    When I tap "+" in People and send an invite
    Then the invitee will join at depth 1
```

**Acceptance criteria**
- [ ] `ClientsListView` (search, sort, Removed collapsed), `ClientDetailView` sections per ux §3.4, notes add/edit/delete, "Booking paused" row with Clear, invited-by/invitees tappable, Message button (route to thread; enabled in S10.3), `RemoveClientSheet` full sheet (ux §4.7).
- [ ] "+" opens `InviteView` from S6.3.

**Definition of done**
- [ ] Tests written first (red) and passing: `ios/NailSpaTests/ClientLevelLabelTests.swift` (incl. "via request (confirmed by Kara Lee)"), `ios/NailSpaTests/RemoveSheetCopyTests.swift`, `ios/NailSpaUITests/RemoveClientUITests.swift`
- [ ] `scripts/ios-test.sh unit` and `scripts/ios-test.sh ui` green
- [ ] Verified locally: `pnpm db:reset`; Simulator → Yoyo → People › Clients → Mia → Clear pause; add a note on Kara; remove Mia → picker → Mia → closed screen
- [ ] Docs updated if behaviour/architecture changed
- [ ] ADR added/superseded if this story makes or changes a decision (see AGENTS.md › Decisions)
- [ ] PR into `develop` reviewed by the reviewer agent

**Files**: create `ios/NailSpa/Views/Owner/{ClientsListView,ClientDetailView,NotesSection,RemoveClientSheet}.swift`, tests named above; modify `ios/NailSpa/Views/Owner/PeopleView.swift`, `ios/NailSpa/Models/APIModels.swift`

---

## E9 — Booking

**Goal:** pick a day, a time, a service, confirm, in under a minute; one client per day guaranteed by the database; Yoyo runs her calendar. **Milestone:** M3 Booking. **S9.1, S9.2, S9.3, S9.5, S9.6 are the first vertical slice and are built straight after the M1 core.**

### S9.1 — Availability, studio facts and services (read API)
<!-- issue: milestone="M3 Booking" labels="story,server" depends="S2.4" -->

**As a** client **I want** to see which days and start times are open **so that** I only ever pick something I can actually book.

**Scenarios**
```gherkin
Feature: Availability
  Scenario: Ninety-minute service ends by 14:00
    Given the day is 9:00–14:00 with a 30-minute step
    Then startTimes for a 90-minute service are 540, 570, …, 750
    And 780 is not offered

  Scenario: Every date in the window has a state
    Given Kara holds tomorrow and next Sunday is closed
    When Mia GETs /api/v1/availability?from=<today>&to=<today+28>
    Then the response lists every date from tomorrow to the window end as {date, state}
    And tomorrow is "taken", next Sunday is "closed", and <+3> is "bookable"
    And today is not listed, nor any date beyond bookingWindowDays
    And no entry says who holds a day

  Scenario: Start times for a date carry the services that fit
    When Mia GETs /api/v1/availability/<+3>
    Then she gets starts like {"minute":750,"serviceIds":["svc_gel","svc_polish"]}
    And the 90-minute service id is absent from 780 onwards

  Scenario: Today is never bookable
    When Mia GETs /api/v1/availability/<today>
    Then she gets 404 {"error":"not_bookable"}

  Scenario: Changing my own booking
    When Kara GETs /api/v1/availability?from&to&excludeBookingId=<her booking>
    Then her own day is "bookable"

  Scenario: A closed or taken date has no start times
    When Mia GETs /api/v1/availability/<next Sunday>
    Then she gets 404 {"error":"not_bookable"}
    And the body is identical for /api/v1/availability/<tomorrow> (taken)

  Scenario: Studio facts hide secrets
    When a client GETs /api/v1/studio
    Then the body has studioName, ownerName, timezone, dayStartMinute, dayEndMinute, slotStepMinutes, bookingWindowDays, venmoHandle
    And no address, addressNote or secretPhrase
```

**Acceptance criteria**
- [ ] `src/lib/availability.ts` pure, composing `booking.ts` (`startTimes`, `bookableDates`) rather than re-implementing it: `datesFor({today, from, to, closedDays, heldDays, settings})` and `startsFor(date, services, settings)` → `[{minute, serviceIds}]` where each id's service ends by `dayEndMinute` (ADR 0005, 0007: the window starts tomorrow; no notice or evening cut-off in v1).
- [ ] `GET /api/v1/availability?from&to&excludeBookingId?` (C) → `{dates: [{date: "YYYY-MM-DD", state: "bookable" | "closed" | "taken"}]}` for **every** date from tomorrow to the window end (ADR 0067, architecture §4); `from/to` clamped to that range; `closed` wins over `taken`; `excludeBookingId` (the caller's own booking only) makes its day count as not held.
- [ ] `GET /api/v1/availability/[date]?excludeBookingId?` (C) → `{date, starts: [{minute, serviceIds}]}`; a date that isn't bookable → 404 `{error:"not_bookable"}` (same body for closed, taken, today, outside window).
- [ ] `GET /api/v1/studio` (C), `GET /api/v1/services` (C; active, sorted `{id, name, priceCents, durationMinutes}`); demo users see the same calendar but their bookings never hold days.
- [ ] Never returns who holds a day.

**Definition of done**
- [ ] Tests written first (red) and passing: `src/lib/availability.test.ts` (edges: 12:30 + 90 min, today excluded, window end, closed and taken states, DST day), `src/app/api/v1/studio/route.test.ts`, `src/app/api/v1/services/route.test.ts`, `src/app/api/v1/availability/route.test.ts`, `src/app/api/v1/availability/[date]/route.test.ts`
- [ ] `pnpm lint && pnpm build && pnpm typecheck && pnpm exec vitest run` green
- [ ] Verified locally: `pnpm db:reset`; as Mia `curl "localhost:3000/api/v1/availability?from=<today>&to=<+28>"` → no today; tomorrow `taken`, next Sunday `closed`, the rest `bookable`; `curl localhost:3000/api/v1/availability/<tomorrow>` → 404 `not_bookable`; `curl localhost:3000/api/v1/availability/<+3>` → the 90-minute service id last appears at 750
- [ ] Docs updated if behaviour/architecture changed
- [ ] ADR added/superseded if this story makes or changes a decision (see AGENTS.md › Decisions)
- [ ] PR into `develop` reviewed by the reviewer agent

**Files**: create `src/lib/availability.ts`, `src/app/api/v1/studio/route.ts`, `src/app/api/v1/services/route.ts`, `src/app/api/v1/availability/route.ts`, `src/app/api/v1/availability/[date]/route.ts`, tests beside each; modify `src/lib/dto.ts`

### S9.2 — Client booking API: book, list, change, cancel
<!-- issue: milestone="M3 Booking" labels="story,server" depends="S9.1,S2.5" -->

> **Changed by [ADR 0110](adrs/0110-iphone-only-apple-sign-in-no-phone-no-sms.md):** confirmation, change and cancel notices are pushes plus in-app records; `bookingDto` gains `canShowAddress` (S4, S5a).

**As a** client **I want** to book, move and cancel my visit **so that** I'm in control without messaging Yoyo, and two people can never get the same day.

**Scenarios**
```gherkin
Feature: Booking
  Scenario: Book an open day
    Given I am Kara with no upcoming booking after cancelling tomorrow's
    When I POST /api/v1/bookings {"serviceId":"svc_gel","date":"<+3>","startMinute":630}
    Then I get 201 with a booking holding that day and snapshots of name, duration, price
    And the outbox has my confirmation text and Yoyo's "New booking" push

  Scenario: Two people race for one day
    Given Kara has no upcoming booking and Yoyo has cleared Mia's pause
    When Kara and Mia POST the same date at the same moment
    Then one gets 201 and the other 409 {"error":"day_taken"}

  Scenario: Double tap
    When Kara POSTs twice concurrently for two different days
    Then one succeeds and the other gets 409 {"error":"max_upcoming"}

  Scenario: Paused
    Given Mia is paused
    When she POSTs a booking
    Then she gets 403 {"error":"booking_paused"} with the ux copy as message

  Scenario: Move my visit keeps the old day until the new one succeeds
    When Kara PATCHes her booking to a taken day
    Then she gets 409 day_taken and still holds the original day

  Scenario: Moving is never refused for having a visit
    Given Kara's one upcoming booking is tomorrow and maxUpcoming is 1
    When Kara PATCHes it to <+5>
    Then she gets 200 and holds <+5>, not 409 max_upcoming

  Scenario: Cancel
    When Kara DELETEs her booking
    Then it is CANCELLED by CLIENT with dayHold null and Yoyo gets "Cancelled" push

  Scenario: Not mine looks like not there
    When Mia PATCHes Kara's booking id
    Then she gets 404
```

**Acceptance criteria**
- [ ] `src/lib/bookingService.ts`: `createBooking`, `changeBooking`, `cancelBooking` — interactive transaction, `SELECT … FOR UPDATE` on the client's `User` row, then `booking.canBook` (ADR 0005, 0007), service active; `dayHold` always from `booking.dayHoldFor` (ADR 0045); `P2002` on `dayHold` → `409 day_taken`; change/cancel only when `booking.canClientChange` (same-day visits → 409 `same_day_change`, "message Yoyo"); demo user never holds a day and sends no owner alerts (ADR 0023).
- [ ] `changeBooking` excludes the booking being moved: it calls `booking.canBook` with a `moving: { date }` context (the booking's current date) and passes `upcomingCount` and held days exactly as stored — `canBook` takes the moved visit out itself — so the client's own booking does not count toward `maxUpcoming` and moving never refuses with `has_upcoming`. (`canBook`'s `moving` context is being added in `booking.ts` separately; build on it.)
- [ ] `BookingRefusal` → HTTP: `paused` 403 `booking_paused`; `has_upcoming` 409 `max_upcoming`; `day_unavailable` 409 `day_closed` or `day_taken` (closed checked first); `too_long` 400 `too_long_for_start`; `outside_window` 400 `outside_window`; `not_active` 403 `forbidden`. No notice or cancellation cut-off beyond "not same-day" in v1. Each carries the ux §6.3 `message`.
- [ ] Routes: `GET/POST /api/v1/bookings`, `PATCH/DELETE /api/v1/bookings/[id]` (C); `bookingDto` with `{id, date, startMinute, serviceName, durationMinutes, priceCents, status, paid, canPay, canChange}`. **No address in any client DTO** (ADR 0068).
- [ ] Sends via `notify`: client confirmation `booking-confirm:<id>`, change `booking-change:<id>:<n>`, cancel `booking-cancel:<id>`; owner pushes route `/owner/calendar/<date>`. A booking for tomorrow made after 17:00 gets its reminder on the next tick (S11.3).
- [ ] `src/lib/bookingService.db.test.ts` proves the `dayHold` race and the double-tap guard against Docker Postgres.

**Definition of done**
- [ ] Tests written first (red) and passing: `src/lib/bookingService.test.ts`, `src/app/api/v1/bookings/route.test.ts`, `src/app/api/v1/bookings/[id]/route.test.ts`, `src/lib/bookingService.db.test.ts` (`pnpm test:db`)
- [ ] `pnpm lint && pnpm build && pnpm typecheck && pnpm exec vitest run` green (+ `pnpm test:db`)
- [ ] Verified locally: `pnpm db:reset`; as Mia (after clearing her pause via Prisma Studio) POST Kara's tomorrow → `409 day_taken`; POST today → `400 outside_window` (ADR 0007); as Kara cancel tomorrow, book `+3` 10:30 → confirmation text + owner push in `/dev/outbox`
- [ ] Docs updated if behaviour/architecture changed
- [ ] ADR added/superseded if this story makes or changes a decision (see AGENTS.md › Decisions)
- [ ] PR into `develop` reviewed by the reviewer agent

**Files**: create `src/lib/bookingService.ts`, `src/lib/bookingService.db.test.ts`, `src/app/api/v1/bookings/route.ts`, `src/app/api/v1/bookings/[id]/route.ts`, tests beside each; modify `src/lib/dto.ts`

### S9.3 — Owner calendar, Today, booking actions, no-shows and closed days (API)
<!-- issue: milestone="M3 Booking" labels="story,server" depends="S9.2" -->

> **Changed by [ADR 0110](adrs/0110-iphone-only-apple-sign-in-no-phone-no-sms.md):** client notices are pushes plus in-app records, not texts (S5a).

**As** Yoyo **I want** my calendar with names, and to cancel, complete, mark no-show or paid, and close days **so that** the book reflects reality.

**Scenarios**
```gherkin
Feature: Owner calendar
  Scenario: Owner sees the new booking (slice)
    Given Kara booked <+3> 10:30
    When Yoyo GETs /api/v1/owner/calendar?from=<today>&to=<+28>
    Then <+3> shows Kara Lee, 10:30, Gel manicure, $45, BOOKED
    And demo bookings are not listed

  Scenario: Second no-show pauses booking
    Given Mia has 1 no-show and noShowLimit 2
    When Yoyo PATCHes a booking {"action":"no_show"}
    Then Mia's noShowCount is 2, bookingPaused is true, and she gets the "we missed you" text
    And the booking's dayHold is null

  Scenario: Closing a held day is refused
    When Yoyo PUTs /api/v1/owner/closed-days/<tomorrow>
    Then she gets 409 {"error":"day_has_booking"}

  Scenario: Owner cancels
    When Yoyo PATCHes {"action":"cancel"}
    Then the booking is CANCELLED by OWNER and the client gets "Yoyo has had to cancel" text
```

**Acceptance criteria**
- [ ] `GET /api/v1/owner/calendar?from&to` → `{days: [{date, closed, closedNote?, booking?: {id, clientId, clientName, startMinute, serviceName, durationMinutes, priceCents, status, paidAt}}]}`.
- [ ] `GET /api/v1/owner/today` → `{date, closed, booking?, notesCount, needsYou: {requests, unpaid: [{bookingId, clientName, priceCents, date}], unreadThreads}}` (unread threads count is 0 until S10.1).
- [ ] `PATCH /api/v1/owner/bookings/[id] {action: cancel|complete|no_show|paid|unpaid}` via `booking.ts`; no-show uses `applyNoShow` (ADR 0006) and `dayHoldFor`, which releases the day (`dayHold = null`) so a no-show never blocks a rebooking; `paid`/`unpaid` set/clear `paidAt`; illegal transitions → 409 `{error:"bad_transition"}`.
- [ ] `PUT /api/v1/owner/closed-days/[date] {note?}` (409 `day_has_booking` while a held `BOOKED` booking exists), `DELETE` reopens.
- [ ] All under `owner/**` with `requireOwner`.

**Definition of done**
- [ ] Tests written first (red) and passing: `src/app/api/v1/owner/calendar/route.test.ts`, `src/app/api/v1/owner/today/route.test.ts`, `src/app/api/v1/owner/bookings/[id]/route.test.ts`, `src/app/api/v1/owner/closed-days/[date]/route.test.ts`
- [ ] `pnpm lint && pnpm build && pnpm typecheck && pnpm exec vitest run` green
- [ ] Verified locally: `pnpm db:reset`; as Yoyo PUT closed-day on tomorrow → 409 (Kara's seeded visit); as Kara cancel her seeded tomorrow visit first (`DELETE /api/v1/bookings/<id>`; with it she'd get `409 max_upcoming`), then book `+3`; as Yoyo `GET owner/calendar` shows it; PATCH Mia's last-week booking `paid`
- [ ] Docs updated if behaviour/architecture changed (architecture §4 gains `GET owner/today`)
- [ ] ADR added/superseded if this story makes or changes a decision (see AGENTS.md › Decisions)
- [ ] PR into `develop` reviewed by the reviewer agent

**Files**: create `src/app/api/v1/owner/calendar/route.ts`, `src/app/api/v1/owner/today/route.ts`, `src/app/api/v1/owner/bookings/[id]/route.ts`, `src/app/api/v1/owner/closed-days/[date]/route.ts`, tests beside each; modify `docs/architecture.md` (§4 table)

### S9.4 — Owner services and settings API
<!-- issue: milestone="M3 Booking" labels="story,server" depends="S2.4,S3.4" -->

**As** Yoyo **I want** to edit my menu, hours, rules, phrase, Venmo handle, address and terms **so that** the studio runs my way without a developer.

**Scenarios**
```gherkin
Feature: Owner settings
  Scenario: Editing a price does not rewrite history
    Given Kara's booking snapshot is $45
    When Yoyo PATCHes the service price to 5000
    Then Kara's booking still shows $45

  Scenario: New studio terms bump the version
    When Yoyo PATCHes studioTerms
    Then termsVersion increments and active clients are at needs_terms

  Scenario: Invalid hours
    When Yoyo PATCHes dayStartMinute 840 and dayEndMinute 540
    Then she gets 400 {"error":"invalid_settings"}
```

**Acceptance criteria**
- [ ] `GET/POST /api/v1/owner/services`, `PATCH /api/v1/owner/services/[id]` (`name`, `priceCents` ≥ 0, `durationMinutes` multiple of 15 and ≤ day length, `active`, `sortOrder`); no hard delete (deactivate).
- [ ] `GET/PATCH /api/v1/owner/settings`: all owner-editable `Settings` fields (no notice / evening cut-off field in v1); zod bounds (start < end, step ∈ {15, 30, 60}, window 1–90, maxUpcoming 1–3, noShowLimit 1–5, inviteTtlDays 1–30, timezone fixed in v1); phrase 3–60 chars; changing `studioTerms` bumps `termsVersion` in the same update.
- [ ] Payments log: `GET /api/v1/owner/payments?from&to` → completed bookings with `paidAt` and totals.

**Definition of done**
- [ ] Tests written first (red) and passing: `src/app/api/v1/owner/services/route.test.ts`, `src/app/api/v1/owner/services/[id]/route.test.ts`, `src/app/api/v1/owner/settings/route.test.ts`, `src/app/api/v1/owner/payments/route.test.ts`, `src/lib/settings.test.ts` (validation)
- [ ] `pnpm lint && pnpm build && pnpm typecheck && pnpm exec vitest run` green
- [ ] Verified locally: as Yoyo PATCH the gel price → as Kara `/api/v1/services` shows the new price, `/api/v1/bookings` shows the old snapshot; PATCH terms → Kara `/me` `needs_terms`
- [ ] Docs updated if behaviour/architecture changed (architecture §4 gains `owner/payments`)
- [ ] ADR added/superseded if this story makes or changes a decision (see AGENTS.md › Decisions)
- [ ] PR into `develop` reviewed by the reviewer agent

**Files**: create `src/app/api/v1/owner/services/route.ts`, `src/app/api/v1/owner/services/[id]/route.ts`, `src/app/api/v1/owner/settings/route.ts`, `src/app/api/v1/owner/payments/route.ts`, tests beside each; modify `src/lib/settings.ts`, `docs/architecture.md`

### S9.5 — iOS client: My appointment and the Book flow
<!-- issue: milestone="M3 Booking" labels="story,ios" depends="S9.1,S9.2,S4.2" -->

> **Changed by [ADR 0110](adrs/0110-iphone-only-apple-sign-in-no-phone-no-sms.md):** a confirmed visit shows **Show address** in its window (17:00 the day before to the end of the visit day), from `canShowAddress` (S4, I4).

**As an** iPhone client **I want** to see my next visit and book one in under a minute **so that** booking feels effortless.

**Scenarios**
```gherkin
Feature: iOS booking
  Scenario: Client books (smoke, slice)
    Given I launch as "persona_l1" after Kara's tomorrow booking is cancelled by the test setup
    When I tap "Book a visit", pick an open day, "10:30", "Gel manicure — $45 · 60 min" and "Book"
    Then I see "You're booked! See you <Day d Mon> at 10:30am."
    And My appointment shows that visit

  Scenario: Times fit the shortest service; longer ones disabled
    Given I pick 1:00pm
    Then services longer than 60 minutes show "(too long for 1:00pm)" and are disabled

  Scenario: Lost race
    Given the day is taken between load and Book
    Then I see "Someone just booked that day. Pick another?" and the calendar refreshes

  Scenario: Already booked
    Given I have an upcoming visit
    When I open Book
    Then I see "You can have one visit booked at a time." and "Change my visit"
```

**Acceptance criteria**
- [ ] `Views/Client/VisitView.swift` (upcoming card, empty state, paused state, past visits placeholder) and `Views/Client/BookView.swift` sheet with day grid → time chips → service `Picker` → sticky summary + Book (ux §4.4); `Calendar` pinned to the studio zone from `/studio`.
- [ ] `Booking/SlotFormatter.swift` (`660 → "11:00am"`, `"2026-12-04" → "Thu 4 Dec"`), `Booking/BookingDraft.swift` (keeps the service if it still fits after time change, else clears) — pure + tested.
- [ ] VoiceOver labels per ux §7; Dynamic Type at AX sizes switches to the list layout.
- [ ] Day grid from `GET /api/v1/availability?from&to`: `closed` and `taken` dates dimmed with their reason ("Yoyo's closed that day." / "That day's taken.", ux §5), today labelled "Not bookable today", only `bookable` dates selectable; a `404 not_bookable` from the date call (it changed meanwhile) refreshes the grid; time chips and the service picker from `GET /api/v1/availability/<date>` — a service is enabled for a time only if its id is in that start's `serviceIds` (no phone-side fit maths).
- [ ] Error `message` from the server shown verbatim; `day_taken` refreshes availability.
- [ ] UI tests start from the seeded state (`scripts/ios-test.sh ui` resets it) and prepare anything else through the public API with the persona's token (e.g. the test `DELETE`s Kara's seeded tomorrow booking before booking) — no new dev-only endpoints.

**Definition of done**
- [ ] Tests written first (red) and passing: `ios/NailSpaTests/SlotFormatterTests.swift`, `ios/NailSpaTests/BookingDraftTests.swift`, `ios/NailSpaUITests/BookingUITests.swift`
- [ ] `scripts/ios-test.sh unit` and `scripts/ios-test.sh ui` green
- [ ] Verified locally: `pnpm db:reset`; Simulator → Kara → cancel tomorrow (API `curl` until S9.7) → Book a visit → `+3` 10:30 Gel → booked; `/dev/outbox` shows the confirmation text
- [ ] Docs updated if behaviour/architecture changed
- [ ] ADR added/superseded if this story makes or changes a decision (see AGENTS.md › Decisions)
- [ ] PR into `develop` reviewed by the reviewer agent

**Files**: create `ios/NailSpa/Views/Client/{VisitView,BookView,DayGridView,TimeChipsView,AppointmentCard}.swift`, `ios/NailSpa/Booking/{SlotFormatter,BookingDraft,StudioCalendar}.swift`, tests named above; modify `ios/NailSpa/Models/APIModels.swift`, `ios/NailSpa/Views/Client/ClientTabs.swift`

### S9.6 — iOS owner: Today and Calendar
<!-- issue: milestone="M3 Booking" labels="story,ios" depends="S9.3,S4.2" -->

**As** Yoyo **I want** Today's client card with one-tap actions and a month calendar with day detail **so that** I see bookings the moment they're made and keep the book accurate.

**Scenarios**
```gherkin
Feature: Owner Today and Calendar
  Scenario: Owner sees the client's booking (slice)
    Given Kara booked <+3> 10:30 on her phone
    When I launch as "persona_owner" and open Calendar › <+3>
    Then I see "Kara Lee · 10:30am · Gel manicure · $45"

  Scenario: Owner marks completed, paid and no-show (smoke)
    Given the test moves the dev clock two days ahead (POST /api/dev/clock), so Kara's seeded visit is yesterday and still BOOKED
    And the clock is reset afterwards
    When I open it and tap "Mark completed" then "Paid"
    Then the row shows "Paid"

  Scenario: Close a day
    When I open an empty day and tap "Close day"
    Then it shows "Closed"
    And a day with a booking shows "Cancel the booking first to close this day."
```

**Acceptance criteria**
- [ ] `Views/Owner/TodayView.swift`: today's card (name, time, service, price, notes count, Mark completed / No-show / Paid), "Needs you" (unpaid, requests, unread), empty/closed states (ux §5).
- [ ] `Views/Owner/CalendarView.swift`: month grid + agenda; `DayDetailView` with booking actions (cancel with confirm, complete, no-show, paid/unpaid), Close day / Reopen, close a range (repeated PUTs, stops at the first held day and reports it).
- [ ] Routes `/owner/calendar/<date>` and `/owner/today` open these screens.

**Definition of done**
- [ ] Tests written first (red) and passing: `ios/NailSpaTests/OwnerDayStateTests.swift` (booking status → available actions), `ios/NailSpaUITests/OwnerCalendarUITests.swift`
- [ ] `scripts/ios-test.sh unit` and `scripts/ios-test.sh ui` green
- [ ] Verified locally (the vertical slice): `pnpm db:reset`; Simulator → Kara → cancel her seeded tomorrow visit first (else Book shows "one visit at a time") → book `+3` → picker → Yoyo → Calendar → `+3` shows Kara; mark Mia's last-week visit Paid; `scripts/sim-push.sh /owner/calendar/<+3> "New booking" "Kara · …"` opens that day
- [ ] Docs updated if behaviour/architecture changed
- [ ] ADR added/superseded if this story makes or changes a decision (see AGENTS.md › Decisions)
- [ ] PR into `develop` reviewed by the reviewer agent

**Files**: create `ios/NailSpa/Views/Owner/{TodayView,CalendarView,DayDetailView,OwnerBookingActions}.swift`, tests named above; modify `ios/NailSpa/Views/Owner/OwnerTabs.swift`, `ios/NailSpa/Navigation/Router.swift`, `ios/NailSpa/Models/APIModels.swift`

### S9.7 — iOS client: change, cancel, past visits and Pay on Venmo
<!-- issue: milestone="M3 Booking" labels="story,ios" depends="S9.5" -->

> **Changed by [ADR 0110](adrs/0110-iphone-only-apple-sign-in-no-phone-no-sms.md):** Add to Calendar still never carries the address (now ADR 0110, not 0068); notices are pushes, not texts (I4, S5a).

**As an** iPhone client **I want** to move or cancel my visit and pay Yoyo on Venmo afterwards **so that** I don't need to message her for routine things.

**Scenarios**
```gherkin
Feature: Change, cancel, pay
  Scenario: Client reschedules and cancels (smoke)
    Given I launch as "persona_l1" with a visit tomorrow
    When I tap "Change", pick <+5> 11:00 and "Move my visit"
    Then I see "All set — see you <+5> at 11:00am."
    When I tap "Cancel visit" and confirm
    Then I see "Your visit is cancelled. Book again anytime."

  Scenario: Pay link after the visit
    Given my visit was marked completed and unpaid
    Then I see "Thanks for coming in! Total $45." and "Pay Yoyo on Venmo"
    And the link is venmo://paycharge?txn=pay&recipients=yoyo-nails&amount=45&note=Nails%20<date>

  Scenario: Same-day visit (ADR 0007)
    Given my visit is today
    Then Change and Cancel are replaced by "Message Yoyo" with "It's your visit day, so please message Yoyo to change it."
```

**Acceptance criteria**
- [ ] Change opens `BookView` prefilled with `excludeBookingId`; button "Move my visit"; `PATCH`.
- [ ] Cancel confirm dialog (ux §4.5) → `DELETE`.
- [ ] Past visits list (date, service, price, Paid/Unpaid word).
- [ ] `Booking/VenmoLink.swift`: `venmo://` URL with amount from the snapshot, falling back to `https://venmo.com/<handle>` when Venmo isn't installed; shown once the end time passes or status COMPLETED, until paid.
- [ ] Add to Calendar (EventKit, no address — ADR 0068) on the booked screen.
- [ ] Change/Cancel availability comes from the server's `canChange`, not phone-side date maths.

**Definition of done**
- [ ] Tests written first (red) and passing: `ios/NailSpaTests/VenmoLinkTests.swift`, `ios/NailSpaTests/SameDayCopyTests.swift`, `ios/NailSpaUITests/RescheduleCancelUITests.swift`
- [ ] `scripts/ios-test.sh unit` and `scripts/ios-test.sh ui` green
- [ ] Verified locally: `pnpm db:reset`; Simulator → Kara → Change → `+5` → moved; Cancel → cancelled (texts in outbox); → Mia (after Yoyo marks last week completed) sees the Venmo card; tapping opens Safari to venmo.com in the Simulator
- [ ] Docs updated if behaviour/architecture changed
- [ ] ADR added/superseded if this story makes or changes a decision (see AGENTS.md › Decisions)
- [ ] PR into `develop` reviewed by the reviewer agent

**Files**: create `ios/NailSpa/Booking/VenmoLink.swift`, `ios/NailSpa/Views/Client/{PastVisitsView,PayCard,CalendarExport}.swift`, tests named above; modify `ios/NailSpa/Views/Client/{VisitView,BookView}.swift`

### S9.8 — iOS owner Settings: menu, hours and rules, days off, joining, money, home, legal
<!-- issue: milestone="M3 Booking" labels="story,ios" depends="S9.4,S9.6" -->

> **Changed by [ADR 0111](adrs/0111-deterministic-only-no-ai.md):** there is no AI usage row; `owner/ai-usage` is gone.

**As** Yoyo **I want** one grouped Settings screen **so that** I change my menu, hours, phrase, Venmo and address myself.

**Scenarios**
```gherkin
Feature: Owner settings
  Scenario: Add a service
    Given I launch as "persona_owner"
    When I open Settings › Menu and add "Polish change — $20 · 30 min"
    Then clients see it in the Book flow

  Scenario: Change the secret phrase
    When I set the phrase to "velvet"
    Then join requests with "babycakes" are filtered

  Scenario: Payments log
    When I open Settings › Payments log
    Then I see completed visits with Paid/Unpaid and month totals
```

**Acceptance criteria**
- [ ] Sections per ux §3.4: Studio (Menu, Hours & rules, Days off), Joining (Secret phrase, Invite expiry), Money (Venmo handle, Payments log), Home (Address & arrival notes), Legal (Studio terms with version and a warning that saving re-asks everyone), AI usage row (month-to-date vs ceiling from `owner/ai-usage`), Sign out.
- [ ] Server `error`/`message` shown inline under the field.

**Definition of done**
- [ ] Tests written first (red) and passing: `ios/NailSpaTests/SettingsFormTests.swift` (minute ↔ time conversions, price cents), `ios/NailSpaUITests/OwnerSettingsUITests.swift` (add a service, see it as Kara)
- [ ] `scripts/ios-test.sh unit` and `scripts/ios-test.sh ui` green
- [ ] Verified locally: `pnpm db:reset`; Simulator → Yoyo → Settings → add a service, change hours to 10:00–14:00 → Kara's Book shows first chip 10:00; edit terms → Kara sees Terms on next launch
- [ ] Docs updated if behaviour/architecture changed
- [ ] ADR added/superseded if this story makes or changes a decision (see AGENTS.md › Decisions)
- [ ] PR into `develop` reviewed by the reviewer agent

**Files**: create `ios/NailSpa/Views/Owner/Settings/{SettingsView,MenuView,ServiceEditView,HoursRulesView,DaysOffView,JoiningView,MoneyView,PaymentsLogView,HomeView,LegalView}.swift`, tests named above

### S9.9 — Web booking: home, book, change, cancel and Venmo
<!-- issue: milestone="M3 Booking" labels="story,web" depends="S9.2,S5.2" -->

> **Changed by [ADR 0110](adrs/0110-iphone-only-apple-sign-in-no-phone-no-sms.md):** moot: no web booking (W1).

**As an** Android or desktop client **I want** the same booking flow on the website **so that** I don't need an iPhone.

**Scenarios**
```gherkin
Feature: Web booking
  Scenario: Book on the web
    Given I signed in as Kara at /dev and cancelled tomorrow
    When I open /book and pick a day, 10:30 and a service, then "Book"
    Then a live region announces "You're booked" and / shows the visit

  Scenario: Keyboard calendar
    Given focus is on the day grid
    When I press the right arrow
    Then focus moves to the next day and its status is announced

  Scenario: Day taken meanwhile
    Then I see "Someone just booked that day. Pick another?"

  Scenario: Closed day
    When I move focus to next Sunday
    Then it is announced as "Yoyo's closed that day." and cannot be chosen
```

**Acceptance criteria**
- [ ] `/` (active client): appointment card, Change/Cancel, past visits, pay card (`https://venmo.com/<handle>?txn=pay&amount=…&note=…` on web), paused state, vouch card (from S7.5).
- [ ] `/book`: one page, progressive day (`role="grid"`, arrow keys; dates and their `bookable`/`closed`/`taken` state from `GET /api/v1/availability?from&to`, non-bookable days `aria-disabled` with the reason announced) → time (`radiogroup`, from `GET /api/v1/availability/<date>`) → `<select>` service (options not in that start's `serviceIds` disabled with reason) → sticky summary + Book; `?change=<id>` mode with "Move my visit"; `.ics` download with no address.
- [ ] Cancel uses `<dialog>` with ux §4.5 copy.

**Definition of done**
- [ ] Tests written first (red) and passing: `src/app/book/BookFlow.test.tsx`, `src/components/DayGrid.test.tsx`, `src/components/TimeChips.test.tsx`, `src/lib/ics.test.ts`, `src/lib/venmo.test.ts`
- [ ] `pnpm lint && pnpm build && pnpm typecheck && pnpm exec vitest run` green
- [ ] Verified locally: `pnpm db:reset`; Simulator Safari → `/dev` → Kara → cancel tomorrow → `/book` → book `+3` → change to `+5` → cancel; as Yoyo in the iOS app, Calendar reflects each step
- [ ] Docs updated if behaviour/architecture changed
- [ ] ADR added/superseded if this story makes or changes a decision (see AGENTS.md › Decisions)
- [ ] PR into `develop` reviewed by the reviewer agent

**Files**: create `src/app/book/{page,BookFlow}.tsx`, `src/components/{DayGrid,TimeChips,AppointmentCard,PayCard}.tsx`, `src/lib/ics.ts`, `src/lib/venmo.ts`, tests named above; modify `src/app/page.tsx`

---

## E10 — Messages

**Goal:** one thread per client with Yoyo, on web and iOS; Yoyo replies from her phone. **Milestone:** M4 Communication.

### S10.1 — Messages API (client thread and owner inbox)
<!-- issue: milestone="M4 Communication" labels="story,server" depends="S2.4,S2.5" -->

> **Changed by [ADR 0110](adrs/0110-iphone-only-apple-sign-in-no-phone-no-sms.md):** no reply text: Yoyo's reply is a push and the thread; system lines (`Message.system`, `noticeKey`) are the in-app record and never count unread (S5a).

**As a** client **I want** to message Yoyo, and as Yoyo to see every thread and reply **so that** questions about a visit don't need personal texts.

**Scenarios**
```gherkin
Feature: Messages
  Scenario: Kara writes to Yoyo
    When Kara POSTs /api/v1/messages {"body":"Can I do almond shape?"}
    Then I get 201 and Yoyo gets push "Kara Lee" with route /owner/threads/persona_l1

  Scenario: Yoyo replies
    When Yoyo POSTs /api/v1/owner/threads/persona_l1 {"body":"Of course!"}
    Then Kara gets push "Yoyo" with route /messages
    And a web-only client with no device gets the text "Yoyo's: Yoyo replied to your message. <link>"

  Scenario: Reading marks read
    When Kara GETs /api/v1/messages
    Then owner messages get readAt and Yoyo's unread count drops

  Scenario: A client cannot read another thread
    When Mia GETs /api/v1/owner/threads/persona_l1
    Then she gets 403
```

**Acceptance criteria**
- [ ] `GET /api/v1/messages?before=<id>` (C, page of 50, newest last) and `POST /api/v1/messages {body: 1–2000}`; GET marks owner→client messages read.
- [ ] `GET /api/v1/owner/threads` → `[{clientId, clientName, lastMessage, lastAt, unread}]` unread first; `GET/POST /api/v1/owner/threads/[clientId]`; GET marks client→owner read; removed/deleted clients' threads read-only (POST → 409 `client_inactive`).
- [ ] `notify` keys `message:<id>`; owner push body = first 100 chars; client push "Yoyo"; SMS fallback for a client with no device uses new copy `messageReplyText` (not in ux §6.1 — added there). This is a new decision (a new text type for the A2P campaign samples in S1.2), so this PR adds an ADR.
- [ ] `owner/today` `needsYou.unreadThreads` now real.

**Definition of done**
- [ ] Tests written first (red) and passing: `src/app/api/v1/messages/route.test.ts`, `src/app/api/v1/owner/threads/route.test.ts`, `src/app/api/v1/owner/threads/[clientId]/route.test.ts`, extend `src/lib/notify.test.ts`
- [ ] `pnpm lint && pnpm build && pnpm typecheck && pnpm exec vitest run` green
- [ ] Verified locally: `pnpm db:reset`; as Kara POST a message → owner push in `/dev/outbox`; as Yoyo GET threads (Kara unread) → reply → Kara push
- [ ] Docs updated if behaviour/architecture changed (ux §6.1 new copy row)
- [ ] ADR added/superseded if this story makes or changes a decision (see AGENTS.md › Decisions)
- [ ] PR into `develop` reviewed by the reviewer agent

**Files**: create `src/app/api/v1/messages/route.ts`, `src/app/api/v1/owner/threads/route.ts`, `src/app/api/v1/owner/threads/[clientId]/route.ts`, tests beside each; modify `src/lib/copy.ts`, `src/lib/notify.ts`, `src/app/api/v1/owner/today/route.ts`, `docs/ux-design.md`

### S10.2 — Web messages
<!-- issue: milestone="M4 Communication" labels="story,web" depends="S10.1,S5.2" -->

> **Changed by [ADR 0110](adrs/0110-iphone-only-apple-sign-in-no-phone-no-sms.md):** moot: no web messages (W1).

**As a** web client **I want** my thread with Yoyo **so that** I can ask questions without the app.

**Scenarios**
```gherkin
Feature: Web messages
  Scenario: Send and see the reply
    Given I signed in as Kara at /dev
    When I open /messages and send "Running 5 min late"
    Then it appears at the bottom
    And Yoyo's reply appears within 15 seconds without reloading

  Scenario: Failed send
    Given the network drops
    Then my message shows "Not sent · Tap to retry"
```

**Acceptance criteria**
- [ ] `/messages`: bubbles (`MessageBubble` component), composer with Enter-to-send on desktop, empty state copy (ux §5), polling every 15 s while visible (paused when `document.hidden`), optimistic send with retry.

**Definition of done**
- [ ] Tests written first (red) and passing: `src/app/messages/Thread.test.tsx`, `src/components/MessageBubble.test.tsx`, `src/lib/poll.test.ts`
- [ ] `pnpm lint && pnpm build && pnpm typecheck && pnpm exec vitest run` green
- [ ] Verified locally: Simulator Safari `/dev` → Kara → `/messages` → send; iOS app as Yoyo (after S10.3) or `curl` as Yoyo → reply appears within 15 s
- [ ] Docs updated if behaviour/architecture changed
- [ ] ADR added/superseded if this story makes or changes a decision (see AGENTS.md › Decisions)
- [ ] PR into `develop` reviewed by the reviewer agent

**Files**: create `src/app/messages/{page,Thread}.tsx`, `src/components/MessageBubble.tsx`, `src/lib/poll.ts`, tests named above

### S10.3 — iOS messages: client thread and owner inbox
<!-- issue: milestone="M4 Communication" labels="story,ios" depends="S10.1,S4.3" -->

> **Changed by [ADR 0110](adrs/0110-iphone-only-apple-sign-in-no-phone-no-sms.md):** the thread also shows system lines, the in-app record of every notification (I5).

**As** Kara and as Yoyo **I want** messages in the app, refreshed on open and on push **so that** we can talk without leaving it.

**Scenarios**
```gherkin
Feature: iOS messages
  Scenario: Client and owner message each other (smoke)
    Given I launch as "persona_l1" and send "Can I do almond shape?"
    When I relaunch as "persona_owner" and open Messages
    Then Kara Lee's thread is first with an unread dot
    When I reply "Of course!"
    And I relaunch as "persona_l1"
    Then I see "Of course!"

  Scenario: Push tap opens the thread
    When Yoyo taps a push with route /owner/threads/persona_l1
    Then Kara's thread opens
```

**Acceptance criteria**
- [ ] `Views/Shared/ThreadView.swift` used by both roles; `Views/Owner/ThreadsListView.swift` (unread first, Messages tab badge = unread threads, "View client" link); refresh on appear and on push receipt for the open thread.
- [ ] Client Detail "Message" (S8.2) opens the thread.

**Definition of done**
- [ ] Tests written first (red) and passing: `ios/NailSpaTests/ThreadOrderingTests.swift`, `ios/NailSpaUITests/MessagesUITests.swift`
- [ ] `scripts/ios-test.sh unit` and `scripts/ios-test.sh ui` green
- [ ] Verified locally: `SIM_PUSH=1 pnpm dev`; Simulator → Kara → send → picker → Yoyo → banner tap opens the thread → reply
- [ ] Docs updated if behaviour/architecture changed
- [ ] ADR added/superseded if this story makes or changes a decision (see AGENTS.md › Decisions)
- [ ] PR into `develop` reviewed by the reviewer agent

**Files**: create `ios/NailSpa/Views/Shared/{ThreadView,MessageBubble,Composer}.swift`, `ios/NailSpa/Views/Owner/ThreadsListView.swift`, `ios/NailSpa/Views/Client/MessagesTab.swift`, tests named above; modify `ios/NailSpa/Navigation/Router.swift`, `ios/NailSpa/Views/Owner/ClientDetailView.swift`

---

## E11 — Notifications and scheduled jobs

**Goal:** the right person hears about the right thing at the right time, exactly once, and a tap opens the right screen. **Milestone:** M4 Communication.

### S11.1 — Device registration and the real APNs provider
<!-- issue: milestone="M4 Communication" labels="story,server" depends="S2.2,S2.4" -->

**As the** studio **I want** devices registered per environment and pushes sent through APNs with a route **so that** real phones get real notifications that open the right screen.

**Scenarios**
```gherkin
Feature: Devices and APNs
  Scenario: Register a sandbox token
    When Kara POSTs /api/v1/devices {"token":"abc…","apnsEnv":"sandbox"}
    Then a DeviceToken row exists for Kara with apnsEnv "sandbox"

  Scenario: Token moves to the new signer
    Given the token was registered by Mia
    When Kara registers the same token
    Then it belongs to Kara only

  Scenario: Push carries the route
    When the APNs provider sends {title, body, route:"/messages"}
    Then the payload has aps.alert and top-level "route":"/messages"
    And it goes to api.sandbox.push.apple.com for a sandbox token

  Scenario: Dead token
    When APNs answers 410 Unregistered
    Then the DeviceToken row is deleted
```

**Acceptance criteria**
- [ ] `POST /api/v1/devices {token, apnsEnv: sandbox|production}`, `DELETE /api/v1/devices {token}` (S); `devices.ts` stores `apnsEnv`, reassigns on conflict.
- [ ] `push.ts` fixes (Roughly's version omits both): `sendPushNotification` puts `route` in the payload (top level, beside `aps`; AGENTS.md: every push carries a `route`), plus `threadId?`, `collapseId?`; the APNs host is chosen per token from `DeviceToken.apnsEnv` (`sandbox` → `api.sandbox.push.apple.com`, `production` → `api.push.apple.com`), not from a global env var; `src/lib/providers/apns.ts` implements `PushProvider` over it.
- [ ] Sign-out (`auth/signout`) accepts optional `{deviceToken}` and deletes it.

**Definition of done**
- [ ] Tests written first (red) and passing: `src/app/api/v1/devices/route.test.ts`, extend `src/lib/devices.test.ts`, extend `src/lib/push.test.ts`, `src/lib/providers/apns.test.ts`
- [ ] `pnpm lint && pnpm build && pnpm typecheck && pnpm exec vitest run` green
- [ ] Verified locally: as Kara `curl` register a token → row in Prisma Studio; fake push still lands in outbox; real APNs needs a device + key (owner-provided) — state in the PR whether it was exercised
- [ ] Docs updated if behaviour/architecture changed
- [ ] ADR added/superseded if this story makes or changes a decision (see AGENTS.md › Decisions)
- [ ] PR into `develop` reviewed by the reviewer agent

**Files**: create `src/app/api/v1/devices/route.ts`, `src/lib/providers/apns.ts`, tests beside each; modify `src/lib/devices.ts`, `src/lib/push.ts`, `src/lib/providers/index.ts`, `src/app/api/v1/auth/signout/route.ts`

### S11.2 — Cron tick, Notice retries and request deadlines
<!-- issue: milestone="M4 Communication" labels="story,server,infra" depends="S2.5,S7.3" -->

> **Changed by [ADR 0110](adrs/0110-iphone-only-apple-sign-in-no-phone-no-sms.md):** the cron's decline is a push (the stage screen is the record), not a text (S5a).

**As the** studio **I want** one idempotent scheduled entry point that catches up whenever it runs **so that** jobs happen on time hourly, and still happen if Vercel only runs it once a day.

**Scenarios**
```gherkin
Feature: Cron tick
  Scenario: Unauthorised
    When GET /api/cron/tick without "Authorization: Bearer $CRON_SECRET"
    Then 401

  Scenario: Request deadline hands the card to Yoyo
    Given Priya's CONFIRMING request is past deadlineAt
    When the tick runs
    Then it is WITH_OWNER, the card is built, and Yoyo gets "New request"

  Scenario: Filtered request declines on the same clock
    Given a FILTERED request is past deadlineAt
    When the tick runs
    Then it is DECLINED and the requester gets the neutral text

  Scenario: Overlapping ticks
    When two ticks run at once
    Then every notice is sent once and the second reports "skipped"

  Scenario Outline: Daily fallback runs every evening job
    Given the tick runs only at "<utc>"
    Then reminder, briefing and unpaid jobs are all due for studio date "<studio>"
    Examples:
      | utc                  | studio     |
      | 2026-12-02T01:00:00Z | 2026-12-01 |
      | 2026-07-02T01:00:00Z | 2026-07-01 |
```

**Acceptance criteria**
- [ ] `vercel.json` gains `"crons": [{"path": "/api/cron/tick", "schedule": "0 * * * *"}]`.
- [ ] `src/lib/jobs.ts`: registry `{name, dueAt(studioNow, settings) → boolean, run(now)}`; `runDueJobs(now)` returns `{studioDate, studioMinute, jobs: {<name>: {sent, skipped, failed}}}`; failed Notices with `attempts < 3` are retried by the job that owns their key.
- [ ] Jobs in this story: `requestDeadlines` (any tick), `rateLimitCleanup` (any tick). Reminder, unpaid and briefing jobs register in S11.3/S11.4.
- [ ] `GET /api/cron/tick` (bearer `CRON_SECRET`, `timingSafeEqual`), uses `clock.now()`.
- [ ] Plan is Vercel Pro with the hourly tick; daily fallback per ADR 0054: on Vercel Hobby the schedule becomes `0 1 * * *` (01:00 UTC = 20:00 EST / 21:00 EDT), late enough that the 17:00 reminder, 18:00 unpaid nudge and 19:00 briefing are all due in both DST offsets (a "~21:00 UTC" schedule would be 16:00 EST and miss them). Test proves both offsets. Note: Vercel Hobby **rejects** an hourly cron at deploy time (the deploy fails), so the fallback is never automatic: switching `vercel.json` to `0 1 * * *` is a manual change, needed only if the project ever leaves Pro. We are on Pro.

**Definition of done**
- [ ] Tests written first (red) and passing: `src/lib/jobs.test.ts` (due logic, both DST offsets, daily-only schedule), `src/app/api/cron/tick/route.test.ts`
- [ ] `pnpm lint && pnpm build && pnpm typecheck && pnpm exec vitest run` green
- [ ] Verified locally: `pnpm db:reset`; `POST /api/dev/clock` to 48 h after seeding; `curl -H "Authorization: Bearer dev-cron-secret" localhost:3000/api/cron/tick | jq` → Priya's card built, owner push in outbox; tick again → `skipped`
- [ ] Docs updated if behaviour/architecture changed (architecture §6.2 fallback schedule, if not already aligned)
- [ ] ADR added/superseded if this story makes or changes a decision (see AGENTS.md › Decisions)
- [ ] PR into `develop` reviewed by the reviewer agent

**Files**: create `src/lib/jobs.ts`, `src/app/api/cron/tick/route.ts`, tests beside each; modify `vercel.json`, `src/lib/notices.ts`, `src/lib/joinRequests.ts`, `docs/architecture.md`

### S11.3 — Day-before reminders and the unpaid nudge
<!-- issue: milestone="M4 Communication" labels="story,server" depends="S11.2,S9.3" -->

> **Changed by [ADR 0110](adrs/0110-iphone-only-apple-sign-in-no-phone-no-sms.md):** the reminder is a push, "The address is in the app.", plus its in-app record, and never carries the address; the address window opens at the same 17:00 (`REMINDER_HOUR`). The unpaid nudge has no text fallback (S4, S5a).

**As a** client **I want** a reminder with the address the evening before, and as Yoyo a nudge about unpaid visits **so that** nobody gets lost and nothing goes unpaid.

**Scenarios**
```gherkin
Feature: Reminders
  Scenario: Reminder at 17:00 the day before
    Given Kara has a BOOKED visit tomorrow at 10:00
    And the dev clock is today 17:05 studio time
    When the tick runs
    Then Kara gets the text with the address and arrival notes
    And a push "See you tomorrow" with route /bookings/<id> and no address

  Scenario: Booked after the reminder hour
    Given it is 20:00 and Kara books tomorrow
    When the next tick runs
    Then the reminder goes out once

  Scenario: Cancelled before the tick
    Given the booking was cancelled at 16:00
    Then no reminder is sent

  Scenario: Moved after the reminder → reminded again for the new date
    Given Kara was reminded at 17:05 for tomorrow (key reminder:<id>:<tomorrow>)
    And she moves the visit to <+5>
    When the clock is 17:05 on <+4> and the tick runs
    Then she gets a new reminder with the address for <+5> (key reminder:<id>:<+5>)
    And a second tick that evening reports it "skipped"

  Scenario: Unpaid nudge
    Given today's visit is COMPLETED and unpaid
    And the clock is 18:05 studio time
    When the tick runs
    Then Yoyo gets "Did Kara pay today? Tap to mark it." with route /owner/today
```

**Acceptance criteria**
- [ ] Job `reminders` (ADR 0068): due when studio hour ≥ 17; BOOKED bookings for `addDays(today, 1)`, not demo; key `reminder:<bookingId>:<date>` (ADR 0071, amending ADR 0055's example), so a visit moved after its reminder is reminded again for the new date; SMS uses `reminderText` (the only text with the address); push has no address.
- [ ] Job `unpaidNudge`: due at studio hour ≥ 18; today's COMPLETED-unpaid or still-BOOKED-past-end bookings; one push per day key `unpaid:<date>` (names the first client and the count); owner text only if she has no device.
- [ ] The unpaid nudge is an owner **push** at 18:00 studio time (ux §4.9/§6.2), not a text (text only as the no-device fallback above).

**Definition of done**
- [ ] Tests written first (red) and passing: `src/lib/jobs/reminders.test.ts`, `src/lib/jobs/unpaidNudge.test.ts`
- [ ] `pnpm lint && pnpm build && pnpm typecheck && pnpm exec vitest run` green
- [ ] Verified locally: `pnpm db:reset`; clock to today 17:05 (studio) → tick → Kara's reminder text with the seeded address in `/dev/outbox`; with `SIM_PUSH=1` and the app signed in as Kara, tapping the banner opens Visit; tick again → `skipped`
- [ ] Docs updated if behaviour/architecture changed
- [ ] ADR added/superseded if this story makes or changes a decision (see AGENTS.md › Decisions)
- [ ] PR into `develop` reviewed by the reviewer agent

**Files**: create `src/lib/jobs/reminders.ts`, `src/lib/jobs/unpaidNudge.ts`, tests beside each; modify `src/lib/jobs.ts`

### S11.4 — Evening briefing (facts narrated, notes verbatim)
<!-- issue: milestone="M4 Communication" labels="story,server" depends="S11.2,S7.3,S8.1" -->

> **Changed by [ADR 0111](adrs/0111-deterministic-only-no-ai.md):** no model. The briefing summary is a template over the facts (ux-design §6.4); her notes are still appended verbatim.

> **Changed by [ADR 0110](adrs/0110-iphone-only-apple-sign-in-no-phone-no-sms.md):** no text fallback for the briefing (S5a).

**As** Yoyo **I want** an evening summary of tomorrow with my own notes **so that** I'm ready without opening three screens — and my private notes never go to an AI.

**Scenarios**
```gherkin
Feature: Briefing
  Scenario: Tomorrow has a client
    Given Kara is booked tomorrow 10:00 Gel manicure and Yoyo has a note on Kara
    And the clock is 19:05
    When the tick runs
    Then a Briefing row for tomorrow exists
    And its body has the model's narration of the schedule facts followed by "Your notes on Kara:" and the note text verbatim
    And Yoyo gets push "Tomorrow" "Kara at 10:00am — Gel manicure. 1 note." with route /owner/briefing/<date>

  Scenario: Notes never reach the model
    When the briefing is generated
    Then the LLM provider's input contains no note text

  Scenario: Nothing tomorrow
    Then the push says "No one booked tomorrow."

  Scenario: Ceiling spent
    Then the narration comes from the template and notes are still appended
```

**Acceptance criteria**
- [ ] `src/lib/briefing.ts`: `briefingFacts(date)` (client first name, start, service, duration, closed flag, pending request count, unpaid count — no phone, no address, no notes), `narrate(facts)` via `ai.writeBriefing` or template, `composeBriefing(narration, notes)` appends notes verbatim (code only), `buildBriefing(date, now)` upserts `Briefing`.
- [ ] Job `eveningBriefing`: due hour ≥ 19; key `briefing:<tomorrow>`; push copy from ux §6.2 built in code.
- [ ] `GET /api/v1/owner/briefing?date=` → `{date, body, generatedAt}`; builds on demand if missing.
- [ ] Implements ADR 0010; architecture §7 "Data minimisation" updated to match it (the ADR lists this follow-up).

**Definition of done**
- [ ] Tests written first (red) and passing: `src/lib/briefing.test.ts` (provider mock asserts no note text in input), `src/lib/jobs/eveningBriefing.test.ts`, `src/app/api/v1/owner/briefing/route.test.ts`
- [ ] `pnpm lint && pnpm build && pnpm typecheck && pnpm exec vitest run` green
- [ ] Verified locally: `pnpm db:reset`; add a note on Kara as Yoyo; clock 19:05 → tick → outbox push "Tomorrow"; `GET owner/briefing?date=<tomorrow>` shows the fake narration + verbatim note
- [ ] Docs updated if behaviour/architecture changed (architecture §7)
- [ ] ADR added/superseded if this story makes or changes a decision (see AGENTS.md › Decisions)
- [ ] PR into `develop` reviewed by the reviewer agent

**Files**: create `src/lib/briefing.ts`, `src/lib/jobs/eveningBriefing.ts`, `src/app/api/v1/owner/briefing/route.ts`, tests beside each; modify `src/lib/jobs.ts`, `docs/architecture.md`

### S11.5 — iOS push: permission, registration, tap smoke test and tomorrow preview
<!-- issue: milestone="M4 Communication" labels="story,ios" depends="S11.1,S11.4,S4.3" -->

> **Changed by [ADR 0110](adrs/0110-iphone-only-apple-sign-in-no-phone-no-sms.md):** ask for notification permission early (on sending a join request or redeeming an invite, after admission, or at the first booking) and show a "Notifications are off" banner (I5).

**As an** iPhone user **I want** to allow notifications once and have taps open the right screen; as Yoyo, to see tomorrow's briefing on Today **so that** the app keeps me informed without searching.

**Scenarios**
```gherkin
Feature: iOS push
  Scenario: Registration
    Given I allowed notifications
    When APNs returns a device token
    Then the app POSTs /api/v1/devices with apnsEnv "sandbox" in Debug

  Scenario: Push tap routes (smoke)
    Given the script sends a push with route "/owner/briefing/<tomorrow>" to the booted Simulator
    When I launch as "persona_owner" and tap it
    Then Today opens with the tomorrow preview expanded

  Scenario: Client reminder tap
    When Kara taps a push with route "/bookings/<id>"
    Then the Visit tab is shown

  Scenario: Sign-out unregisters
    When I sign out
    Then DELETE /api/v1/devices is called before the token is cleared
```

**Acceptance criteria**
- [ ] Permission asked at a meaningful moment: client after first booking; owner on first launch of owner mode. Denied → Account shows "Notifications are off" with a Settings link.
- [ ] `Push/PushRegistrar.swift`: `registerForRemoteNotifications`, hex token, `apnsEnv` from build setting `APS_ENVIRONMENT` (`development` → `sandbox`).
- [ ] Today shows "Tomorrow" preview from `owner/briefing` (collapsed; expanded when routed).
- [ ] `PushRouteUITests` extended to every route in ux §4.10.

**Definition of done**
- [ ] Tests written first (red) and passing: `ios/NailSpaTests/PushRegistrarTests.swift`, `ios/NailSpaUITests/PushRouteUITests.swift` (extended)
- [ ] `scripts/ios-test.sh unit` and `scripts/ios-test.sh ui` green
- [ ] Verified locally: `SIM_PUSH=1 pnpm dev`; Simulator → Yoyo → allow notifications; clock 19:05 → tick → banner → tap → Today with preview; → Kara → clock 17:05 day before → tick → banner → Visit
- [ ] Docs updated if behaviour/architecture changed
- [ ] ADR added/superseded if this story makes or changes a decision (see AGENTS.md › Decisions)
- [ ] PR into `develop` reviewed by the reviewer agent

**Files**: create `ios/NailSpa/Push/PushRegistrar.swift`, `ios/NailSpa/Views/Owner/TomorrowPreview.swift`, tests named above; modify `ios/NailSpa/App.swift`, `ios/NailSpa/Views/Owner/TodayView.swift`, `ios/NailSpa/State/AppState.swift`

### S11.6 — Real Twilio providers and STOP opt-out
<!-- issue: milestone="M4 Communication" labels="story,server" depends="S2.2,S2.5,S3.3" -->

> **Changed by [ADR 0110](adrs/0110-iphone-only-apple-sign-in-no-phone-no-sms.md):** superseded: no Twilio providers, STOP handling or opt-out; they are removed (S6).

**As the** studio **I want** real codes and texts through Twilio, honouring STOP **so that** production can reach people lawfully.

**Scenarios**
```gherkin
Feature: Twilio
  Scenario: Verify through Twilio
    Given SMS_PROVIDER=twilio and Twilio test credentials
    When phone/start runs for "+15005550006"
    Then a Verify request is made to TWILIO_VERIFY_SERVICE_SID

  Scenario: Opted-out number
    When Twilio returns error 21610
    Then the user's smsOptedOutAt is set, the Notice is "sent" with lastError "opted_out", and later texts are skipped

  Scenario: Verify errors map to our codes
    When Twilio Verify says the code is expired (20404)
    Then phone/check returns 400 {"error":"code_expired"}
```

**Acceptance criteria**
- [ ] `src/lib/providers/twilioVerify.ts`, `src/lib/providers/twilioSms.ts` (REST via `fetch` with basic auth or the `twilio` SDK — only here); Messaging Service SID as sender; status mapping for 21610, 21211 (bad number), 20404, 60202 (max attempts → `too_many_codes`).
- [ ] The Verify service is configured with **max 5 check attempts per verification** (documented with the other Verify settings). Since ADR 0086 there is no per-number guess limit of our own; this cap is what stops guessing one live code from many accounts.
- [ ] Production startup asserts all `TWILIO_*` vars present.

**Definition of done**
- [ ] Tests written first (red) and passing: `src/lib/providers/twilioVerify.test.ts`, `src/lib/providers/twilioSms.test.ts` (fetch mocked), extend `src/lib/notify.test.ts` (opt-out)
- [ ] `pnpm lint && pnpm build && pnpm typecheck && pnpm exec vitest run` green
- [ ] Verified locally: with owner-provided **test** credentials, `SMS_PROVIDER=twilio pnpm dev`, phone/start for magic number `+15005550006` succeeds; never with real numbers other than the developer's own (AGENTS.md "Ask first")
- [ ] Docs updated if behaviour/architecture changed
- [ ] ADR added/superseded if this story makes or changes a decision (see AGENTS.md › Decisions)
- [ ] PR into `develop` reviewed by the reviewer agent

**Files**: create `src/lib/providers/twilioVerify.ts`, `src/lib/providers/twilioSms.ts`, tests beside each; modify `src/lib/providers/index.ts`, `src/lib/notify.ts`

---

## E12 — Account

**Goal:** people can change their details and delete their account in-app (App Store 5.1.1(v)), with Apple tokens revoked. **Milestone:** M4 Communication.

### S12.1 — Account API: edit name, change phone, delete with Apple token revocation
<!-- issue: milestone="M4 Communication" labels="story,server" depends="S3.3,S8.1,S2.2" -->

> **Changed by [ADR 0110](adrs/0110-iphone-only-apple-sign-in-no-phone-no-sms.md):** no phone change and no phone fields in deletion; the phone-claim lock goes (S3, S7).

**As a** client **I want** to update my name and number and delete my account **so that** my details are mine to control.

**Scenarios**
```gherkin
Feature: Account
  Scenario: Change name
    When Kara PATCHes /api/v1/me {"name":"Kara Lee-Wong"}
    Then me.name is updated

  Scenario: Change phone re-verifies
    Given Kara is active
    When she completes phone/start and phone/check for "+15555550111" with "000000"
    Then her phone is "+15555550111" and she stays active

  Scenario: Delete
    Given Kara has an upcoming booking and invited Mia
    When she DELETEs /api/v1/me {"confirm":"DELETE","appleAuthorizationCode":"c-123"}
    Then she is DELETED with name, phone, email, accounts, sessions, devices, messages and notes removed
    And her upcoming booking is CANCELLED by SYSTEM and Yoyo gets "Cancelled"
    And past bookings remain pointing at the tombstone
    And Mia is unchanged
    And the Apple revoke provider was called with the exchanged token

  Scenario: Missing confirm
    When she DELETEs without {"confirm":"DELETE"}
    Then 400 {"error":"confirm_required"}

  Scenario: Owner cannot delete herself in-app
    Then Yoyo gets 400 {"error":"owner_cannot_delete"}
```

**Acceptance criteria**
- [ ] `PATCH /api/v1/me {name}` (S, 1–60 chars).
- [ ] Phone change for ACTIVE users reuses `phone/start` + `phone/check`: a number on another live user → 409 `phone_in_use`; linking (architecture §2.4) only applies to empty PENDING users; blocked number → 403 `{error:"phone_unavailable"}` without changing anything.
- [ ] `src/lib/deletion.ts` `deleteAccount(userId, now)` per architecture §5.1 (tombstone) in one transaction; `BlockedIdentity` rows untouched.
- [ ] `src/lib/providers/appleRevoke.ts` (real: mint client-secret JWT from `AUTH_APPLE_KEY_ID`/`AUTH_APPLE_PRIVATE_KEY`/`APNS_TEAM_ID`, exchange code at `/auth/token`, POST `/auth/revoke`; fake: outbox entry kind `revoke`). Failure is logged and does not block deletion. These env vars are already in `.env.example` and architecture §8.4; don't rename them.

**Definition of done**
- [ ] Tests written first (red) and passing: `src/lib/deletion.test.ts`, `src/lib/providers/appleRevoke.test.ts`, extend `src/app/api/v1/me/route.test.ts`, extend `src/app/api/v1/phone/check/route.test.ts`
- [ ] `pnpm lint && pnpm build && pnpm typecheck && pnpm exec vitest run` green
- [ ] Verified locally: `pnpm db:reset`; as Kara `curl -X DELETE …/api/v1/me -d '{"confirm":"DELETE","appleAuthorizationCode":"x"}'` → 200; outbox shows `revoke` and Yoyo's "Cancelled" push; Prisma Studio shows the tombstone and Mia unchanged; dev sign-in as Kara now yields a fresh pending user (persona id no longer resolves → 404)
- [ ] Docs updated if behaviour/architecture changed (architecture §8.4 secrets)
- [ ] ADR added/superseded if this story makes or changes a decision (see AGENTS.md › Decisions)
- [ ] PR into `develop` reviewed by the reviewer agent

**Files**: create `src/lib/deletion.ts`, `src/lib/providers/appleRevoke.ts`, tests beside each; modify `src/app/api/v1/me/route.ts`, `src/app/api/v1/phone/check/route.ts`, `.env.example`, `docs/architecture.md`

### S12.2 — Web account page
<!-- issue: milestone="M4 Communication" labels="story,web" depends="S12.1,S5.2" -->

> **Changed by [ADR 0110](adrs/0110-iphone-only-apple-sign-in-no-phone-no-sms.md):** moot: no web account page (W1).

**As a** web client **I want** an Account page **so that** I can edit my details, read the terms, sign out and delete my account.

**Scenarios**
```gherkin
Feature: Web account
  Scenario: Delete
    Given I signed in as Kara at /dev
    When I open /account, tap "Delete account" and confirm
    Then I land on / with the banner "Your account has been deleted."

  Scenario: Level-1 sees the extra line
    Then the confirm text includes "People you invited keep their accounts."
```

**Acceptance criteria**
- [ ] `/account`: name (inline save), phone (masked; "Change" runs the phone/code steps), Terms & Privacy links, Sign out, Delete account (`<dialog>`, ux §4.8 copy, upcoming visit date in the text).

**Definition of done**
- [ ] Tests written first (red) and passing: `src/app/account/AccountForm.test.tsx`, `src/app/account/DeleteDialog.test.tsx`
- [ ] `pnpm lint && pnpm build && pnpm typecheck && pnpm exec vitest run` green
- [ ] Verified locally: Simulator Safari `/dev` → Kara → `/account` → change name → change phone with `000000` → delete → banner
- [ ] Docs updated if behaviour/architecture changed
- [ ] ADR added/superseded if this story makes or changes a decision (see AGENTS.md › Decisions)
- [ ] PR into `develop` reviewed by the reviewer agent

**Files**: create `src/app/account/{page,AccountForm,DeleteDialog}.tsx`, tests named above

### S12.3 — iOS Account tab
<!-- issue: milestone="M4 Communication" labels="story,ios" depends="S12.1,S4.5,S11.5" -->

> **Changed by [ADR 0110](adrs/0110-iphone-only-apple-sign-in-no-phone-no-sms.md):** Account edits the name only; no phone change (I2).

**As an** iPhone client **I want** Account with edit, notifications, legal, sign out and delete **so that** I control my account from the app, as App Review requires.

**Scenarios**
```gherkin
Feature: iOS account
  Scenario: Client deletes their account (smoke)
    Given I launch as "persona_l1"
    When I open Account › Delete account and tap "Delete account"
    Then I see the sign-in screen with "Your account has been deleted."

  Scenario: Apple user revokes on delete
    Given I signed in with Apple
    When I delete
    Then the app re-runs Sign in with Apple to obtain a fresh authorizationCode and sends it with the request
```

**Acceptance criteria**
- [ ] `Views/Client/AccountView.swift`: name edit, phone change (reuses `PhoneView`), notifications row, Terms & Privacy (SFSafariViewController), Sign out (unregisters device), `#if DEBUG` Developer section (sign out to picker), Delete account (two-button confirm, ux §4.8).
- [ ] Token cleared only after the server confirms deletion.

**Definition of done**
- [ ] Tests written first (red) and passing: `ios/NailSpaTests/DeleteCopyTests.swift` (level-1 line, visit date), `ios/NailSpaUITests/AccountDeleteUITests.swift`
- [ ] `scripts/ios-test.sh unit` and `scripts/ios-test.sh ui` green
- [ ] Verified locally: `pnpm db:reset`; Simulator → Kara → Account → change name → delete → sign-in banner; outbox shows Yoyo's "Cancelled" push
- [ ] Docs updated if behaviour/architecture changed
- [ ] ADR added/superseded if this story makes or changes a decision (see AGENTS.md › Decisions)
- [ ] PR into `develop` reviewed by the reviewer agent

**Files**: create `ios/NailSpa/Views/Client/{AccountView,DeleteAccountView}.swift`, tests named above; modify `ios/NailSpa/Views/Client/ClientTabs.swift`, `ios/NailSpa/Auth/AppleSignIn.swift`

---

## E13 — Launch

**Goal:** the website live on its domain, Yoyo on TestFlight against production, then the App Store (unlisted). **Milestone:** M5 Launch.

### S13.1 — Legal pages, privacy manifest and App Review pack
<!-- issue: milestone="M5 Launch" labels="story,web,ios,docs" depends="S5.1,S9.2,S12.3" -->

> **Changed by [ADR 0110](adrs/0110-iphone-only-apple-sign-in-no-phone-no-sms.md):** the privacy manifest declares no phone number; the review pack uses a reusable demo invite code (redeemed with any Apple ID, which becomes `isDemo`) and the demo account is exempt from the address window: a fixed placeholder on any upcoming booked visit, at any time (S4, S8).

**As** the developer, Thomas Gooch, **I want** privacy, terms and support pages, an accurate privacy manifest and a demo account with review notes **so that** App Review can reach every feature and our disclosures match what we do.

**Scenarios**
```gherkin
Feature: Review readiness
  Scenario: Legal pages are public
    When I open /privacy, /terms and /support signed out
    Then each renders without sign-in
    And /privacy says join-request names and answers and schedule facts may be processed by an AI provider, and that owner notes are not

  Scenario: Demo account never takes a real day
    Given the persona_demo user books tomorrow
    Then dayHold is null, Yoyo's calendar does not list it, and Yoyo gets no push
```

**Acceptance criteria**
- [ ] `/privacy`, `/terms` (platform terms + current studio terms from Settings), `/support` (contact email, how to delete an account).
- [ ] `ios/NailSpa/PrivacyInfo.xcprivacy`: no tracking; name, email, phone, user content, customer support — linked, app functionality; `UserDefaults` reason only if used.
- [ ] `ios/REVIEW-NOTES.md` (only the fenced block is sent to Apple): demo Google account steps, invite-only explanation, owner mode explained with a screen recording link; `ios/STORE-LISTING.md` (name, subtitle, description, keywords, privacy answers matching the manifest).
- [ ] Demo behaviour covered by tests in `src/lib/bookingService.test.ts` and `src/app/api/v1/owner/calendar/route.test.ts` (add if missing).

**Definition of done**
- [ ] Tests written first (red) and passing: `src/app/privacy/page.test.tsx` (AI disclosure text present), demo-account cases named above
- [ ] `pnpm lint && pnpm build && pnpm typecheck && pnpm exec vitest run` green and `scripts/ios-test.sh unit` green
- [ ] Verified locally: Simulator → Demo persona → book tomorrow → Yoyo's Calendar doesn't show it and Kara can still book that day; Safari `/privacy` signed out
- [ ] Docs updated if behaviour/architecture changed
- [ ] ADR added/superseded if this story makes or changes a decision (see AGENTS.md › Decisions)
- [ ] PR into `develop` reviewed by the reviewer agent

**Files**: create `src/app/privacy/page.tsx`, `src/app/terms/page.tsx`, `src/app/support/page.tsx`, `src/app/privacy/page.test.tsx`, `ios/NailSpa/PrivacyInfo.xcprivacy`, `ios/REVIEW-NOTES.md`, `ios/STORE-LISTING.md`; modify `ios/project.yml`

### S13.2 — Universal links and the AASA file
<!-- issue: milestone="M5 Launch" labels="story,server,ios" depends="S6.3,S7.6" -->

> **Changed by [ADR 0110](adrs/0110-iphone-only-apple-sign-in-no-phone-no-sms.md):** the AASA lists `/i/*` only; nothing texts a link (W1).
>
> **Changed by [ADR 0110](adrs/0110-iphone-only-apple-sign-in-no-phone-no-sms.md):** the scenario's hard-coded values are out of date. The paths are `/i/*` only (there is no `/m/*`), and the team in the appID comes from `APNS_TEAM_ID` (team `S84D3BXRYL`), not a constant: `src/lib/aasa.ts`.

**As a** friend tapping an invite text on an iPhone with the app **I want** the app to open instead of Safari **so that** joining is one tap.

**Scenarios**
```gherkin
Feature: Universal links
  Scenario: AASA served
    When I GET /.well-known/apple-app-site-association
    Then 200 Content-Type application/json with appID "S84D3BXRYL.dev.myhumblecoder.nailspa" and paths "/i/*", "/m/*"

  Scenario: Release build claims the domain
    Then the Release entitlements contain "applinks:<domain>"
```

**Acceptance criteria**
- [ ] `src/app/.well-known/apple-app-site-association/route.ts` (no redirect, no extension, JSON content type); domain from `APP_URL`.
- [ ] `project.yml` entitlements `com.apple.developer.associated-domains` per configuration (`APP_DOMAIN` build setting).
- [ ] `LINK_BASE` in production is `https://<domain>`; texts link to `/i/<code>` and `/m/<id>`.

**Definition of done**
- [ ] Tests written first (red) and passing: `src/app/.well-known/apple-app-site-association/route.test.ts`, `ios/NailSpaTests/RouterTests.swift` (https form with the real domain)
- [ ] `pnpm lint && pnpm build && pnpm typecheck && pnpm exec vitest run` green and `scripts/ios-test.sh unit` green
- [ ] Verified locally: `curl -i localhost:3000/.well-known/apple-app-site-association`; real universal-link behaviour verified on the first TestFlight build (S13.4) and recorded there
- [ ] Docs updated if behaviour/architecture changed
- [ ] ADR added/superseded if this story makes or changes a decision (see AGENTS.md › Decisions)
- [ ] PR into `develop` reviewed by the reviewer agent

**Files**: create `src/app/.well-known/apple-app-site-association/route.ts` and test; modify `ios/project.yml`, `ios/NailSpa/NailSpa.entitlements`, `ios/NailSpaTests/RouterTests.swift`

### S13.3 — Production environment: Vercel, Neon, domain, secrets, providers
<!-- issue: milestone="M5 Launch" labels="story,infra,docs" depends="S3.2,S11.1,S11.2,S11.6,S12.1" -->

> **Changed by [ADR 0110](adrs/0110-iphone-only-apple-sign-in-no-phone-no-sms.md):** no `TWILIO_*`, `SMS_PROVIDER`, `OWNER_PHONE` or Google client IDs; `OWNER_EMAIL` (and `OWNER_APPLE_SUB` as the fallback) instead (S3, S6).

**As the** owner **I want** a written, checked production setup **so that** the first deploy works and previews can never touch production data.

**Scenarios**
```gherkin
Feature: Production environment
  Scenario: Missing secret fails the build
    Given VERCEL_ENV=production and CRON_SECRET is unset
    When scripts/vercel-build.mjs runs
    Then it exits non-zero naming CRON_SECRET, before prisma db push

  Scenario: Preview has its own database
    Then the Preview DATABASE_URL points at the Neon dev branch and differs from Production's

  Scenario: Fakes refused
    Given SMS_PROVIDER=fake in production
    Then the deployment fails at startup
```

**Acceptance criteria**
- [ ] `src/lib/envCheck.ts` + call from `scripts/vercel-build.mjs` (production only): required vars from architecture §8.4 plus `APP_URL`, `OWNER_PHONE`, client IDs, `APNS_BUNDLE_ID=dev.myhumblecoder.nailspa`, `LLM_MODEL` in `RATES`.
- [ ] `docs/launch-runbook.md`: Vercel project on Pro with the hourly tick (Hobby fallback `0 1 * * *` per ADR 0054), Neon integration with per-scope `DATABASE_URL` and how to verify both scopes, domain + `APP_URL`, Apple Services ID domain/return URLs, Google Web + iOS clients, Twilio Verify (US-only, Fraud Guard) + Messaging Service (A2P status from S1.2), APNs key, SIWA key (`AUTH_APPLE_KEY_ID`/`AUTH_APPLE_PRIVATE_KEY`), Anthropic key, which vars are Sensitive (not `LLM_MODEL`), owner bootstrap (Yoyo verifies `OWNER_PHONE` first).
- [ ] Every step that touches Vercel, Apple, Google, Twilio or Anthropic is marked **owner** and done by the owner (AGENTS.md "Ask first").
- [ ] The runbook's pre-launch checklist has **Yoyo sets her own secret phrase** (Settings › Joining) before any client is told about the request door: the default `babycakes` is in this repo (seed, PRD, docs) and so is not secret.

**Definition of done**
- [ ] Tests written first (red) and passing: `src/lib/envCheck.test.ts`
- [ ] `pnpm lint && pnpm build && pnpm typecheck && pnpm exec vitest run` green
- [ ] Verified locally: `VERCEL_ENV=production node scripts/vercel-build.mjs` with a missing var fails before any `prisma` call (with `DATABASE_URL` pointing at local Docker); then on a Vercel preview: `/api/health` ok, `/api/dev/personas` 404
- [ ] Docs updated if behaviour/architecture changed
- [ ] ADR added/superseded if this story makes or changes a decision (see AGENTS.md › Decisions)
- [ ] PR into `develop` reviewed by the reviewer agent

**Files**: create `src/lib/envCheck.ts`, `src/lib/envCheck.test.ts`, `docs/launch-runbook.md`; modify `scripts/vercel-build.mjs`

### S13.4 — TestFlight pipeline and Yoyo's first build
<!-- issue: milestone="M5 Launch" labels="story,infra,ios" depends="S13.1,S13.2,S13.3" -->

> **Changed by [ADR 0110](adrs/0110-iphone-only-apple-sign-in-no-phone-no-sms.md):** Yoyo becomes the owner by signing in with Apple as `OWNER_EMAIL` (or `OWNER_APPLE_SUB`), not by verifying `OWNER_PHONE` (S3).

**As** Yoyo **I want** the app on my iPhone through TestFlight, talking to production **so that** I can start running the studio from it.

**Scenarios**
```gherkin
Feature: TestFlight
  Scenario: Manual CD run
    Given the owner approves a run of ios-cd.yml
    Then a Release build with CURRENT_PROJECT_VERSION = run number is uploaded to App Store Connect

  Scenario: Yoyo becomes the owner
    Given production has no OWNER
    When Yoyo signs in on the TestFlight build and verifies OWNER_PHONE
    Then she lands in owner mode
```

**Acceptance criteria**
- [ ] `.github/workflows/ios-cd.yml` (`workflow_dispatch` only; App Store Connect API key from secrets; `xcodegen generate`; archive Release; upload); never triggered by an agent without the owner's OK.
- [ ] `ios/RELEASING.md` (version rules: `MARKETING_VERSION` = App Store Connect version) and `ios/SUBMITTING.md` (review submission steps, Unlisted distribution request after first approval).
- [ ] Owner steps recorded: App ID registered for `dev.myhumblecoder.nailspa` with Sign in with Apple, Push, Associated Domains; external TestFlight group with Yoyo only.
- [ ] On the first build: universal link `https://<domain>/i/<code>` opens the app (S13.2) — result recorded in the PR.

**Definition of done**
- [ ] Tests written first (red) and passing: n/a (pipeline); `ios.yml` Release checks still pass
- [ ] `scripts/ios-test.sh unit` and `scripts/ios-test.sh ui` green
- [ ] Verified locally: Release configuration builds for the Simulator (`xcodebuild -configuration Release … CODE_SIGNING_ALLOWED=NO`) with no dev keys; then on Yoyo's device: sign in, owner mode, receive a real push from a test booking made by the developer's own account
- [ ] Docs updated if behaviour/architecture changed
- [ ] ADR added/superseded if this story makes or changes a decision (see AGENTS.md › Decisions)
- [ ] PR into `develop` reviewed by the reviewer agent

**Files**: create `.github/workflows/ios-cd.yml`, `ios/RELEASING.md`, `ios/SUBMITTING.md`; modify `ios/project.yml` (version settings)

### S13.5 — Release candidate: full smoke suite, production walkthrough, App Store submission
<!-- issue: milestone="M5 Launch" labels="story,infra,ios,docs" depends="S13.4,S8.2,S9.7,S9.8,S9.9,S10.2,S10.3,S11.3,S11.5,S12.2" -->

**As the** owner **I want** proof that every flow works locally and in production before submitting **so that** the release is boring.

**Scenarios**
```gherkin
Feature: Release candidate
  Scenario: All smoke flows green
    When I run "scripts/ios-test.sh ui"
    Then onboarding, booking, reschedule/cancel, invite create, vouch, requester pending, owner approve, owner calendar actions, messages, removal, account delete and push routing pass

  Scenario: Production walkthrough
    Given the production site and the TestFlight build
    Then Yoyo invites a real friend by number, the friend joins on the web, books, and Yoyo sees it and marks it paid
```

**Acceptance criteria**
- [ ] `docs/release-checklist.md`: the full local walkthrough (local-testing §3 + §4) and the production walkthrough above, each with a tick box and who did it.
- [ ] Release PR `develop → main` titled `Release: <what users get>`; merged only by the owner.
- [ ] App Store submission and the Unlisted request done by the owner, using `ios/REVIEW-NOTES.md`.

**Definition of done**
- [ ] Tests written first (red) and passing: all suites — no new tests unless a gap is found (then a fix story)
- [ ] `pnpm lint && pnpm build && pnpm typecheck && pnpm exec vitest run` and `scripts/ios-test.sh ui` green on the release commit
- [ ] Verified locally: the whole `docs/release-checklist.md` local section on a fresh `pnpm db:reset` in the Simulator, with results pasted into the PR
- [ ] Docs updated if behaviour/architecture changed
- [ ] ADR added/superseded if this story makes or changes a decision (see AGENTS.md › Decisions)
- [ ] PR into `develop` reviewed by the reviewer agent

**Files**: create `docs/release-checklist.md`
