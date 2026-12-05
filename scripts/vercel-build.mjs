#!/usr/bin/env node
/**
 * The production build, run by Vercel.
 *
 * Exists for one line: `prisma db push` has to happen **before** the new code
 * serves a request. The CD workflow used to guarantee that by pushing the
 * schema and only then deploying. Now that Vercel's Git integration deploys on
 * push to main, the ordering has to live inside the build instead — a build
 * completes before its deployment is promoted, so schema-then-code still holds.
 *
 * The comment it inherits is worth keeping: on 2026-08-26, main deployed code
 * that selected a column the database did not have yet. Code and database move
 * together or they do not move.
 *
 * Invoked as `npm run vercel-build` rather than directly, because the package
 * manager is what puts `node_modules/.bin` on PATH — run with bare `node` the
 * `prisma` calls below cannot be found.
 *
 * Guarded on VERCEL_ENV, and that guard is the whole safety of this file.
 * Preview deployments build from feature branches against the *production*
 * database unless separate credentials are configured — so an unguarded push
 * would let any open pull request reshape production's schema.
 */
import { execSync } from 'node:child_process'

const run = (command) => execSync(command, { stdio: 'inherit' })

// What production can't run without. A production build missing any of it
// fails here, before the schema push, so it is never promoted; a running
// server never refuses to start over it, because that would take down every
// route the live app calls.
// - Every notice is a push (ADR 0110, ADR 0112): the four variables
//   src/lib/push.ts reads (APNS_ENV_VARS). Scripts may not import from
//   src/lib, so the list is repeated here; push.test.ts fails if it drifts.
// - A client's report of a message reaches the developer by email (ADR
//   0114, App Store guideline 1.2): the two variables
//   src/lib/providers/resend.ts reads (RESEND_ENV_VARS; resend.test.ts fails
//   if this copy drifts). Without them every report email fails quietly into
//   the Notice ledger, and the one independent look at a report about Yoyo's
//   own words is gone, so it is a stop, like the push key.
// - Someone has to be able to become the owner: the bootstrap matches
//   OWNER_EMAIL or OWNER_APPLE_SUB at sign-in, and with both blank it matches
//   nobody (src/lib/ownerBootstrap.ts).
const APNS_ENV = ['APNS_KEY_ID', 'APNS_TEAM_ID', 'APNS_PRIVATE_KEY', 'APNS_BUNDLE_ID']
const EMAIL_ENV = ['RESEND_API_KEY', 'EMAIL_FROM']

const blank = (name) => !process.env[name]?.trim()

function missingProductionEnv() {
  const missing = [...APNS_ENV, ...EMAIL_ENV].filter(blank)
  if (blank('OWNER_EMAIL') && blank('OWNER_APPLE_SUB')) missing.push('OWNER_EMAIL or OWNER_APPLE_SUB')
  return missing
}

run('prisma generate')

if (process.env.VERCEL_ENV === 'production') {
  const missing = missingProductionEnv()
  if (missing.length > 0) {
    console.error(`production build refused: set ${missing.join(', ')} in Vercel (Production scope)`)
    process.exit(1)
  }
  console.log('production build: pushing schema before the code that reads it')
  run('prisma db push --accept-data-loss')
} else {
  console.log(`VERCEL_ENV=${process.env.VERCEL_ENV ?? 'unset'} — skipping schema push`)
}

run('next build')
