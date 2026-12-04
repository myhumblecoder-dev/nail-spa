# Nail Spa

Invite-only booking for a one-chair home nail studio. Clients join only through people the owner trusts, book one appointment per day, and pay in person. Built and owned by BotGuild AI LLC.

- Product: [docs/PRD.md](docs/PRD.md)
- Architecture: [docs/architecture.md](docs/architecture.md)
- UX: [docs/ux-design.md](docs/ux-design.md)
- Work plan: [docs/epics.md](docs/epics.md)
- How work moves through the repo: [AGENTS.md](AGENTS.md)

Stack: SwiftUI iOS app (`ios/`, generated with XcodeGen; iPhone only, Sign in with Apple), Next.js on Vercel (landing site + API), Postgres with Prisma, APNs. No AI: the app is deterministic (ADR 0111).

## Run it locally

```bash
cp .env.example .env.local   # local secrets (gitignored)
docker compose up -d         # Postgres on localhost:5433
pnpm install                 # also turns on the pre-push hook (.githooks)
pnpm db:reset                # schema + seed; refuses anything but localhost
pnpm dev                     # http://localhost:3000
```

`pnpm db:push` applies schema changes without wiping data; `pnpm test:db` runs
the tests that need the local database. More: [docs/local-testing.md](docs/local-testing.md).
