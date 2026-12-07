<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Nail Spa: how work moves through this repo

Yo Candy Nails (working name Nail Spa, still used by the repo, folders and code identifiers) is an invite-only booking app for a one-chair home nail studio, developed by Thomas Gooch. One SwiftUI app (`ios/`) serves the owner (Yoyo) and every client, all on iPhone; the Next.js project (`src/`) is the landing and legal website **and** the API the app uses. What to build is in [docs/PRD.md](docs/PRD.md). How and why is in [docs/architecture.md](docs/architecture.md): read the section for whatever you are about to touch.

Everything above the `END:nextjs-agent-rules` marker is rewritten by `next dev`. Add project rules below this line only.

## Production is one push away

There is **no branch protection**: the repo is private on GitHub's free plan, which has no protection or rulesets for private repos.

- **Never push to `main`.** Vercel deploys a push to `main` immediately, and the build runs `prisma db push --accept-data-loss` against the production database (`scripts/vercel-build.mjs`). Local guards (`.githooks/pre-push`, `.claude/hooks/guard-bash.mjs`, copied from Roughly) block it once installed; the rule holds whether or not they are.
- **Branch flow:** `feat/*`, `fix/*`, `docs/*` or `chore/*` → PR into `develop` → a release PR `develop → main` titled `Release: <what users get>`. Merging the release PR is the production deploy.
- **Schema changes must be additive.** There are no migrations. A rename, drop or type change needs a written plan and the owner's OK before merging, because nothing will stop it.
- **The server ships at once; the app takes days to get through review.** Every API change must keep working with the iOS build currently in TestFlight or the App Store. Remove or change a field only after no live build reads it.
- **Preview deployments use their own database**, never production's (`DATABASE_URL` is scoped per Vercel environment). Never change that scoping.

## Who may merge

- **Into `develop`:** an agent may merge without asking once **both** are true: CI is green for the PR's head commit (every job that ran: `server` and `db` for server changes, `build-and-test` for iOS ones), and an independent review has passed it. Independent means a reviewer that was given the diff and the issue, not the author's account of the change. A required check that never started (for example, no macOS runner) is not green: re-run it.
- **Into `main`:** only the owner, or an agent with the owner's explicit OK for that release PR.

## Ask first

These can't be undone or are seen by the public. Get the owner's explicit OK for each one; approval for one doesn't cover the next.

- Merging any PR into `main`.
- Running `ios-cd.yml`: it uploads to TestFlight and spends a build number for good.
- Anything that touches App Store Connect or the Apple Developer account: app records, App IDs, Bundle ID registration, keys, submitting for review, listing or reviewer-notes pushes.
- Closing or changing the Twilio account. The app no longer uses Twilio ([ADR 0110](docs/adrs/0110-iphone-only-apple-sign-in-no-phone-no-sms.md)); what happens to the account is the owner's call.
- `prisma db push` (or `pnpm db:reset` / `pnpm db:seed`) against anything other than the local Docker database. The seed refuses non-localhost URLs; don't work around it.
- Anything that sends outside the repo: texts or pushes to real people, emails, posts.
- Changing `IDENTITY_HMAC_KEY` anywhere: rotating it silently unblocks every blocked identity.

## Definition of done

Everything runs locally against fakes: no APNs or Apple credentials needed. Setup and walkthrough: [docs/local-testing.md](docs/local-testing.md).

**Test first (TDD is a rule, [ADR 0060](docs/adrs/0060-tdd-red-green-refactor.md)).** For every logic change: write the failing test first and see it fail (**red**), write the least code that makes it pass (**green**), then refactor with the tests still green. A bug fix starts with a test that reproduces the bug. The PR description notes the red→green evidence for each logic change (the test name and that it failed before the change).

**Server** — in this order, because typecheck needs the build's generated route types:

```bash
pnpm lint && pnpm build && pnpm typecheck && pnpm exec vitest run
```

Use `pnpm exec vitest run`, not `pnpm test -- --run` (a filter matching nothing would still exit 0).

Database tests (`*.db.test.ts`) run with `pnpm test:db` against your own database (below). CI's `db` job runs them against a throwaway Postgres service container on every server PR ([ADR 0106](docs/adrs/0106-ci-runs-database-tests-in-a-service-container.md)).

**iOS** — `ios/project.yml` is the source of truth. The `.xcodeproj` is generated and gitignored, so edit `project.yml`, never Xcode's project settings.

```bash
scripts/ios-test.sh unit   # every iOS change; what CI runs
scripts/ios-test.sh ui     # any change to an iOS flow, or to an API a flow calls
```

`unit` is equivalent to:

```bash
cd ios && xcodegen generate
UDID=$(xcrun simctl list devices available | grep -m1 iPhone | grep -oE '[0-9A-F-]{36}')
xcodebuild test -project NailSpa.xcodeproj -scheme NailSpa -destination "id=$UDID" \
  -only-testing:NailSpaTests CODE_SIGNING_ALLOWED=NO
```

`ui` additionally makes sure Docker Postgres is up, runs `pnpm db:push && pnpm db:seed` against your `DATABASE_URL` (`ui --reset` runs `pnpm db:reset`, which Prisma lets only a person run), starts `next dev` with `DEV_AUTH=1` and fake providers on `NAILSPA_UI_PORT` (default 3000; it stops if the port is taken, so pick a free one when another server runs), passes that URL to the app as `-APIBaseURL`, runs `-only-testing:NailSpaUITests` on the same simulator, and stops the server it started ([ADR 0076](docs/adrs/0076-ui-tests-seed-without-reset.md)). The first available iPhone simulator, the same way CI picks one; a fixed device name breaks when a newer runtime lacks it. CI runs on `macos-26` and runs `unit` only (no Docker on macOS runners), so the `ui` result is yours to report.

**End to end:** for a user-visible change, run the flow in the Simulator against the local stack (persona picker, outbox, dev clock, `curl` the cron) and say in the PR what you exercised.

**One database per agent:** engineers and reviewers run in parallel against the same Docker Postgres, and a re-seed of the shared `nail_spa` database wrecks whatever another agent is testing. In your worktree's `.env.local`, point `DATABASE_URL` at your own database (`…/nail_spa_<story>`), create it with `docker exec nail-spa-db-1 createdb -U postgres nail_spa_<story>`, run `pnpm db:push && pnpm db:seed`, and `dropdb` it when you finish. The shared `nail_spa` database is the owner's.

**One simulator per agent:** parallel iOS agents installing the same bundle on one simulator kill each other's runs. Create your own from any available iPhone device type, not a fixed name (`xcrun simctl create nailspa-<story> "$(xcrun simctl list devicetypes | grep -m1 iPhone | sed -E 's/ \(.*//')"`), pass its UDID as `NAILSPA_SIM_UDID` to `scripts/ios-test.sh`, and `xcrun simctl delete` it when you finish.

**Name scratch files uniquely:** the session scratchpad is shared by every agent. Prefix files with your story or PR (`s61-pr-body.md`), never generic names like `pr.md`, and re-read a file you wrote before trusting it.

**Bugs:** reproduce a bug locally before shipping a fix. Don't infer a cause from a thin production log; if the log is too thin, make it say more. In the PR, say which parts of the fix are proven and which are a hypothesis.

## Rules that are easy to break

- **Owner-only data never reaches a client route.** Owner routes live under `src/app/api/v1/owner/**` and call `requireOwner`; client routes return DTOs from `src/lib/dto.ts`, never raw rows. Notes, the invite tree, request cards, other people's phones, the phrase and the address are owner-only. The address reaches a client only through `GET /api/v1/bookings/[id]/address`, inside its window ([ADR 0110](docs/adrs/0110-iphone-only-apple-sign-in-no-phone-no-sms.md)); never in a push, an in-app record line, a calendar entry or any other response.
- **No enumeration.** Invite-preview and join-request responses must not reveal whether a code, phrase or name matched. The address route answers the same `404` in every refused case.
- **Studio time only.** Dates are `"YYYY-MM-DD"` studio-local strings and times are minutes after midnight. Convert only in `src/lib/studioTime.ts`; take "now" only from `src/lib/clock.ts`.
- **`dayHold` is written only by `src/lib/booking.ts`**, together with `status`. It is the one-client-per-day guarantee.
- **External services only through `src/lib/providers/`.** Never import APNs elsewhere; that is what keeps every flow testable with fakes. There is no Twilio and no model SDK.
- **Dev tools stay dev.** `/api/dev/*` and `/dev/*` must go through `devToolsEnabled()`; iOS dev code must be inside `#if DEBUG`. Never weaken either guard.
- **Every send has an idempotency key** in `Notice`. Every push carries a `route`.
- **User text in messages is sanitised.** Any name or other text a user typed that goes into a push or an in-app record line passes through `src/lib/personName.ts` (or an equally strict rule) first: no digits, URLs, newlines, bidi or invisible characters. A requester's name in a member's notification is a phishing vector otherwise.
- **Deterministic only ([ADR 0111](docs/adrs/0111-deterministic-only-no-ai.md)).** No AI or model anywhere, and no probabilistic logic: the same inputs always give the same outputs and wording. Summaries are templates over facts computed in code. Randomness is only for security (invite codes, session tokens, ids) and never changes what a user sees beyond the code or id itself. Rule-based matching such as edit-distance name matching is deterministic and stays.

## Conventions

- **Commits:** conventional style with a scope, e.g. `feat(booking): …`, `fix(ios): …`, `docs(architecture): …`. The subject says what changes for the user; the body says why.
- **Comments explain why, not what.**
- **Tests sit beside the code** (`foo.ts` → `foo.test.ts`). Route tests mock `@/lib/db` and `@/lib/apiAuth` (see `src/lib/devices.test.ts`).
- **Keep it simple.** This is a one-chair studio. Say no to payments in the app, multiple staff, Android, phone numbers or SMS, public listing, reviews, or AI of any kind unless the owner asks.

## Decisions

Every design and architecture decision has an ADR in [docs/adrs/](docs/adrs/README.md). Read the ones that touch your change before changing it.

- **A change that makes or reverses a decision adds an ADR in the same PR**: a new one from `docs/adrs/template.md`, or one that supersedes an existing ADR. Add it to the index in `docs/adrs/README.md`.
- **ADRs are immutable.** Don't edit an Accepted ADR's text; supersede it and change only the old one's `Status` line. If an ADR and `docs/architecture.md` disagree, the newer ADR wins and the doc is fixed in the same PR.
- **The reviewer checks for it.** A PR that changes a decision without an ADR, or contradicts an Accepted ADR without superseding it, does not pass.
- **ADR numbers are assigned by the orchestrator** in your brief. Don't pick the next free number yourself; parallel PRs collide.

## Where things are

| Need | Look in |
|---|---|
| What the product must do | `docs/PRD.md` |
| Why something is built this way | `docs/architecture.md` |
| Each design decision, its reasons and rejected options | `docs/adrs/` (index: `docs/adrs/README.md`) |
| Running and testing everything locally | `docs/local-testing.md` |
| Shipping an iOS build | `ios/RELEASING.md`, `ios/SUBMITTING.md` (M5) |
| Reviewer notes and store copy | `ios/REVIEW-NOTES.md`, `ios/STORE-LISTING.md` (M5) |
| The reference app these patterns come from | `../nutrition-coach` (Roughly) |

## The team

Work is planned as GitHub Issues and done by role agents defined in `.claude/agents/`:

| Agent | Does |
|---|---|
| `ios-engineer` | One issue in `ios/` → one PR to `develop` |
| `server-engineer` | One issue in `src/`, `prisma/`, `scripts/` → one PR to `develop` |
| `reviewer` | Independent, read-only review of a PR; ends with a `VERDICT:` line |

An orchestrating session breaks a goal into issues, runs engineers in separate worktrees (at most two or three at a time), sends each PR to `reviewer`, and merges into `develop` under the rules in "Who may merge". The owner approves the plan and the `develop → main` release.
