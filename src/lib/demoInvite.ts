// The App Review demo invite (ADR 0110, Q10; ADR 0023): the one reusable
// code, which turns whoever redeems it into the demo account. The owner runs
// `pnpm demo:invite` against production before each submission and pastes the
// code it prints into the review notes in App Store Connect.
//
// Each run makes a fresh random code and revokes the old one, rather than
// reusing one well-known code. A fixed code would live in a file, and anyone
// who ever saw it could join as the demo account for good; a fresh one per
// submission means a code from old review notes dies at the next run. It also
// fits how codes are stored: only the hash is kept (ADR 0047), so a code
// can't be printed again later, only replaced.

import { prisma } from '@/lib/db'
import { hashCode, newCode } from '@/lib/codes'

const DAY = 24 * 60 * 60 * 1000

/** Long enough to outlast a review and a resubmission or two. */
export const DEMO_INVITE_DAYS = 30
const MAX_DAYS = 90

/** The inviter's label on the demo invite: what Yoyo sees in her invite list. */
export const DEMO_INVITE_LABEL = 'App Review'

export type DemoInviteArgs =
  | { ok: true; allowLocal: boolean; revoke: boolean; endSessions: boolean; days: number }
  | { ok: false; error: string }

export function parseDemoInviteArgs(argv: string[]): DemoInviteArgs {
  let allowLocal = false
  let revoke = false
  let endSessions = false
  let days = DEMO_INVITE_DAYS
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--allow-local') allowLocal = true
    else if (arg === '--revoke') revoke = true
    else if (arg === '--end-sessions') endSessions = true
    else if (arg === '--days') {
      const value = argv[++i]
      if (!value || !/^\d+$/.test(value) || Number(value) < 1 || Number(value) > MAX_DAYS) {
        return { ok: false, error: `--days takes a whole number from 1 to ${MAX_DAYS}` }
      }
      days = Number(value)
    } else return { ok: false, error: `Unknown argument: ${arg}` }
  }
  // Signing the demo accounts out while printing a fresh code would only let
  // them back in: ending sessions goes with closing the door.
  if (endSessions && !revoke) return { ok: false, error: '--end-sessions goes with --revoke' }
  return { ok: true, allowLocal, revoke, endSessions, days }
}

function isLocalHost(host: string): boolean {
  return (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host === '[::1]' ||
    host === '0.0.0.0' ||
    /^127\.\d+\.\d+\.\d+$/.test(host)
  )
}

/**
 * Where the script would write, refused when it is local unless
 * `--allow-local` says so. The reverse of the seed's guard (ADR 0059): the
 * script is meant for production, and the slip it catches is a forgotten
 * inline DATABASE_URL, which leaves `.env.local`'s local database in place
 * and prints a code that works nowhere a reviewer can reach. Only the host is
 * ever named; the URL carries the password.
 */
export function demoInviteTarget(
  url: string | undefined,
  allowLocal: boolean
): { ok: true; host: string; local: boolean } | { ok: false; error: string } {
  let host = ''
  try {
    host = url ? new URL(url).hostname.toLowerCase() : ''
  } catch {
    host = ''
  }
  if (!host) return { ok: false, error: 'Refusing: DATABASE_URL is missing or unreadable.' }
  const local = isLocalHost(host)
  if (local && !allowLocal) {
    return {
      ok: false,
      error: `Refusing: DATABASE_URL points at a local database ("${host}"). Set DATABASE_URL to the production database inline, or pass --allow-local to try it locally.`,
    }
  }
  return { ok: true, host, local }
}

const LIVE_DEMO_INVITES = { demo: true, revokedAt: null } as const

/**
 * Revokes every live demo invite and creates a fresh one from Yoyo, in one
 * transaction, so there is never more than one working demo code. It writes
 * only demo invites: no other invite and no user is touched, and demo
 * accounts already admitted stay as they are. Returns the code, which exists
 * nowhere else once this returns.
 */
export async function provisionDemoInvite(
  now: Date,
  days: number
): Promise<{ code: string; expiresAt: Date; revoked: number }> {
  return prisma.$transaction(async (tx) => {
    // The demo invite hangs off the owner: an invite needs an ACTIVE inviter
    // to redeem, and Yoyo is the one member who is never removed.
    const owner = await tx.user.findFirst({ where: { role: 'OWNER', status: 'ACTIVE' }, select: { id: true } })
    if (!owner) throw new Error('There is no active owner yet: Yoyo signs in first, then run this again.')

    const { count: revoked } = await tx.invite.updateMany({ where: LIVE_DEMO_INVITES, data: { revokedAt: now } })
    const code = newCode()
    const expiresAt = new Date(now.getTime() + days * DAY)
    await tx.invite.create({
      data: {
        codeHash: hashCode(code),
        inviterId: owner.id,
        inviteeName: DEMO_INVITE_LABEL,
        toPhone: '',
        demo: true,
        expiresAt,
        createdAt: now,
      },
    })
    return { code, expiresAt, revoked }
  })
}

/** Closes the demo door, for after the review: revokes every live demo invite. */
export async function revokeDemoInvites(now: Date): Promise<number> {
  const { count } = await prisma.invite.updateMany({ where: LIVE_DEMO_INVITES, data: { revokedAt: now } })
  return count
}

/**
 * `--revoke --end-sessions` (issue #160): signs every demo account out and
 * stops its pushes, for when a demo code leaked. Yoyo can't do this herself:
 * demo accounts are kept out of her views and removal refuses them.
 *
 * It deletes only sessions and device tokens whose user is `isDemo`; that
 * flag is the whole filter, so no real member, and never the owner, can be
 * signed out by it. The accounts stay ACTIVE: whoever holds the Apple ID of
 * one can sign in again and is back in as that demo account (sign-in finds
 * the user by its Apple account, signIn.ts). What it ends is every session
 * open now; a new demo account still needs a live code, which --revoke
 * closed.
 */
export async function endDemoSessions(): Promise<{ sessions: number; devices: number }> {
  const demoUser = { user: { isDemo: true } } as const
  return prisma.$transaction(async (tx) => {
    const sessions = await tx.session.deleteMany({ where: demoUser })
    const devices = await tx.deviceToken.deleteMany({ where: demoUser })
    return { sessions: sessions.count, devices: devices.count }
  })
}
