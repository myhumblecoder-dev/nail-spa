import { prisma } from '@/lib/db'
import { normalizeEmail, OWNER_DEPTH, type MemberStatus } from '@/lib/membership'

// How Yoyo becomes the owner on a fresh database (architecture §2.4, ADR 0110
// Q1): while no OWNER exists, the sign-in whose Apple-verified email is
// OWNER_EMAIL, or whose Apple sub is OWNER_APPLE_SUB (for Hide My Email), is
// promoted. It promotes the user who is signing in and nothing else: it never
// links or merges accounts by email (ADR 0030). Once an owner exists both
// variables are inert.

// Serialises every bootstrap, so "no owner exists, so this one becomes owner"
// is still true when the promotion is written: two matching sign-ins at once
// can't both become owner. The value is the old phone-claim lock's, which
// this replaces.
export const OWNER_BOOTSTRAP_LOCK = 86_0033

export type OwnerConfig = { email: string | null; appleSub: string | null }

/** The two variables, normalised; unset or blank is null, which matches nothing. */
export function ownerConfig(env: Record<string, string | undefined>): OwnerConfig {
  // A non-ASCII OWNER_EMAIL matches nobody (isAscii, below): checked before
  // lower-casing, which could fold it into an ASCII address.
  const email = env.OWNER_EMAIL && isAscii(env.OWNER_EMAIL) ? normalizeEmail(env.OWNER_EMAIL) : ''
  const appleSub = env.OWNER_APPLE_SUB?.trim() ?? ''
  return { email: email || null, appleSub: appleSub || null }
}

/**
 * Whether this sign-in is the owner's. `emails` must be provider-verified
 * only: an unverified claim of Yoyo's address would otherwise make anyone the
 * owner of every client's data.
 */
export function isOwnerIdentity(
  who: { sub: string; emails: (string | null | undefined)[] },
  config: OwnerConfig
): boolean {
  if (config.appleSub && who.sub === config.appleSub) return true
  if (!config.email) return false
  return who.emails.some((e) => !!e && isAscii(e) && normalizeEmail(e) === config.email)
}

// ASCII only, before lower-casing: Unicode case mapping folds other letters
// onto ASCII ones (U+212A KELVIN SIGN becomes "k"), which would let a
// different address match OWNER_EMAIL.
function isAscii(s: string): boolean {
  return /^[\x00-\x7F]*$/.test(s)
}

// Only someone who can still be admitted. A removed member stays removed, and
// a deleted tombstone must never become the owner (the studio would then have
// an owner nobody can sign in as, and the bootstrap would be inert for good).
const PROMOTABLE: MemberStatus[] = ['PENDING', 'ACTIVE']

/**
 * Promotes `userId` to OWNER if no owner exists yet. True when it did.
 *
 * Under the bootstrap lock, the user's row is locked (FOR NO KEY UPDATE, as
 * account deletion locks it) and re-read before the owner count, so a
 * deletion either commits first and is seen here, or waits and then finds
 * an OWNER it refuses to delete. That row lock is why deletion no longer
 * needs this advisory lock.
 */
export async function bootstrapOwner(userId: string, now: Date): Promise<boolean> {
  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${OWNER_BOOTSTRAP_LOCK})`
      const [user] = await tx.$queryRaw<{ status: MemberStatus }[]>`
        SELECT "status" FROM "User" WHERE "id" = ${userId} FOR NO KEY UPDATE`
      if (!user || !PROMOTABLE.includes(user.status)) return false
      if ((await tx.user.count({ where: { role: 'OWNER' } })) > 0) return false

      await tx.user.update({
        where: { id: userId },
        data: {
          role: 'OWNER',
          status: 'ACTIVE',
          depth: OWNER_DEPTH,
          joinedVia: 'OWNER_BOOTSTRAP',
          invitedById: null,
          admittedAt: now,
        },
      })
      // An owner has no door to wait at; a request she sent first would
      // otherwise reach members and the cron as a stranger's.
      await tx.joinRequest.deleteMany({ where: { requesterId: userId } })
      return true
    },
    { timeout: 15_000, maxWait: 15_000 }
  )
}
