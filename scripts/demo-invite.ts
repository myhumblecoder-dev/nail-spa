/**
 * `pnpm demo:invite`: the App Review demo invite (ADR 0110, Q10), run by the
 * owner against production before each submission. Revokes the old demo
 * invite, creates a fresh one, and prints its code and link once, for the
 * review notes. `--revoke` only closes the door, for after the review;
 * `--revoke --end-sessions` also signs every demo account out and drops its
 * push tokens (issue #160). `--revoke --remove-demo-accounts` removes every
 * demo account for good, blocking its Apple ID (issue #168, ADR 0115), for a
 * code that leaked; it needs production's IDENTITY_HMAC_KEY in the
 * environment (never read from .env.local). Run it twice: the second run
 * removes a redeem that raced the first.
 *
 *   DATABASE_URL='<production url>' LINK_BASE='https://<domain>' pnpm demo:invite
 *   read -rs IDENTITY_HMAC_KEY; export IDENTITY_HMAC_KEY   # not echoed, not in history
 *   DATABASE_URL='<production url>' pnpm demo:invite --revoke --remove-demo-accounts
 *
 * Refuses a local database unless `--allow-local` is given (see
 * src/lib/demoInvite.ts for why, and for why the code is new each run).
 * Agents never run it against anything but their own local database.
 */
import { config } from 'dotenv'
import { demoBlockKey, demoInviteTarget, parseDemoInviteArgs } from '../src/lib/demoInvite'

// Read before the files load: against production, only a key the owner typed
// inline is production's (demoBlockKey).
const inlineHmacKey = process.env.IDENTITY_HMAC_KEY

// The same order as prisma.config.ts; an inline DATABASE_URL still wins.
config({ path: '.env.local', quiet: true })
config({ path: '.env', quiet: true })

function fail(message: string): never {
  console.error(message)
  process.exit(1)
}

const args = parseDemoInviteArgs(process.argv.slice(2))
if (!args.ok) {
  fail(`${args.error}\nUsage: pnpm demo:invite [--days N] [--revoke [--end-sessions] [--remove-demo-accounts]] [--allow-local]`)
}
const target = demoInviteTarget(process.env.DATABASE_URL, args.allowLocal)
if (!target.ok) fail(target.error)
if (args.removeDemoAccounts) {
  const key = demoBlockKey({ local: target.local, inlineKey: inlineHmacKey, loadedKey: process.env.IDENTITY_HMAC_KEY })
  if (!key.ok) fail(key.error)
}

// A production run never uses the dev clock: .env.local's DEV_AUTH and
// DEV_NOW would otherwise date a real invite at a made-up time.
if (!target.local) delete process.env.DEV_AUTH

async function main() {
  if (!target.ok || !args.ok) return
  // Imported only now, so the client reads the DATABASE_URL just checked.
  const { prisma } = await import('../src/lib/db')
  const { now } = await import('../src/lib/clock')
  const { endDemoSessions, provisionDemoInvite, removeDemoAccounts, revokeDemoInvites } = await import('../src/lib/demoInvite')
  const { link, webPath } = await import('../src/lib/links')

  try {
    console.log(`Database host: ${target.host}`)
    if (args.revoke) {
      const revoked = await revokeDemoInvites(now())
      console.log(`Revoked ${revoked} demo invite(s). The demo code no longer works.`)
      if (!args.removeDemoAccounts && !args.endSessions) console.log('Demo accounts already admitted stay, and stay signed in.')
      if (args.removeDemoAccounts) {
        // Covers --end-sessions too: every demo account's sessions and tokens go.
        const removed = await removeDemoAccounts(now())
        console.log(
          `Removed ${removed.accounts} demo account(s) and cancelled ${removed.cancelled} upcoming demo visit(s); ` +
            `ended ${removed.sessions} session(s) and removed ${removed.devices} device token(s) of demo accounts only.`
        )
        console.log(
          'Their Apple IDs are blocked for good: signing in shows the removed screen, and a later demo:invite does not lift it. ' +
            'The next review needs an Apple ID that was not one of these.'
        )
        // A redeem that read the code before --revoke can commit after this
        // run took its locks; a second run removes it, and reports 0 once
        // none is left.
        console.log('Run the same command once more: a demo redeem that raced this run is removed by the second, which reports 0 once none is left.')
      } else if (args.endSessions) {
        const ended = await endDemoSessions()
        console.log(
          `Ended ${ended.sessions} session(s) and removed ${ended.devices} device token(s) of demo accounts only. ` +
            'They are signed out now; the same Apple ID signing in again is let back in.'
        )
      }
      return
    }

    const { code, expiresAt, revoked } = await provisionDemoInvite(now(), args.days)
    let shared: string
    try {
      shared = link(webPath.invite(code))
    } catch {
      shared = `(set LINK_BASE to print it) ${webPath.invite(code)}`
    }
    console.log(`Revoked ${revoked} older demo invite(s).`)
    console.log(`Demo invite code: ${code}`)
    console.log(`Demo invite link: ${shared}`)
    console.log(`Expires:          ${expiresAt.toISOString()}`)
    if (!target.local && !shared.startsWith('https://')) {
      console.log('The link above is not https: set LINK_BASE to the production site inline and run it again.')
    }
    console.log('Put the link in the review notes. It is shown only now; running this again replaces it.')
  } finally {
    await prisma.$disconnect()
  }
}

main().catch((error) => fail(`demo:invite failed: ${(error as Error).message}`))
