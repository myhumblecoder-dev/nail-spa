#!/usr/bin/env node
/**
 * `pnpm db:reset`: the local database back to a known state, in one command.
 * Wipes the schema (`prisma db push --force-reset`), then seeds it.
 *
 * Refuses before touching anything unless DATABASE_URL's host is localhost
 * (ADR 0059): pointed at Neon, --force-reset would wipe real data. Nobody
 * works around this guard.
 *
 * Imports the guard's TypeScript directly: Node 24 strips the types, so the
 * rule lives in one place (src/lib/localDbGuard.ts) with its tests.
 */
import { execFileSync } from 'node:child_process'
import { config } from 'dotenv'
import { assertLocalDatabase } from '../src/lib/localDbGuard.ts'

// The same order as prisma.config.ts, so the guard checks the URL prisma uses.
// dotenv never overrides a variable already set, so an inline DATABASE_URL wins.
config({ path: '.env.local', quiet: true })
config({ path: '.env', quiet: true })

try {
  assertLocalDatabase(process.env.DATABASE_URL, 'db:reset')
} catch (error) {
  console.error(error.message)
  process.exit(1)
}

// A step that ran has already printed its own error, and a Node stack trace
// adds nothing. One that never started (ENOENT: not on PATH) has no exit
// status and printed nothing, so say why.
const run = (command, args) => {
  try {
    execFileSync(command, args, { stdio: 'inherit' })
  } catch (error) {
    if (typeof error.status !== 'number') console.error(`db:reset: ${error.message}`)
    process.exit(error.status ?? 1)
  }
}

run('prisma', ['db', 'push', '--force-reset', '--skip-generate'])
run('tsx', ['prisma/seed.ts'])
