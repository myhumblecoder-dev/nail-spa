import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db'
import { candidatesFor, findBlocked } from '@/lib/blocklist'
import { isBlocked } from '@/lib/membership'
import { personName } from '@/lib/personName'
import type { VerifiedIdentity } from '@/lib/identity'
import { now as clockNow } from '@/lib/clock'
import { bootstrapOwner, isOwnerIdentity, ownerConfig } from '@/lib/ownerBootstrap'

// Turns a verified provider identity into our user (architecture §2.3–2.4).
// Identity is (provider, sub) on Account and nothing else: never the email
// (ADR 0030), and nothing ever links two users into one (ADR 0110).

export type SignInResult = { kind: 'user'; userId: string } | { kind: 'blocked' }

const ACCOUNT_USER = { user: { select: { id: true, status: true, name: true, email: true } } } as const

// Apple's fullName reaches us as unsigned request text, and the name it
// becomes is quoted in Yoyo's pushes. So it passes the same rule as a typed
// name (personName: no digits, links, line breaks, bidi or invisible
// characters), or it is not kept and the terms screen asks for one instead.
function cleanName(fullName: string | null | undefined): string | null {
  return personName(fullName, { min: 1 })
}

function findAccount(identity: VerifiedIdentity) {
  return prisma.account.findUnique({
    where: { provider_providerAccountId: { provider: identity.provider, providerAccountId: identity.sub } },
    select: ACCOUNT_USER,
  })
}

/**
 * The user this identity signs in as, or `blocked`: the caller then answers
 * with the neutral "removed" response and no session (ADR 0069, 0078).
 *
 * - Known (provider, sub): that user. A missing name is filled from
 *   `fullName` (Apple sends it once; the app forwards it every time).
 * - Unknown: a new PENDING user with the Account, unless the sub or email is
 *   on the block list (ADR 0039), in which case no user is created.
 * - A removed member still signs into their own removed user, so they can see
 *   the neutral screen and delete their account (ADR 0074). Any other user
 *   whose identity is blocked is refused, as is a deleted tombstone.
 * - While no owner exists, the user is promoted to owner when the identity is
 *   OWNER_EMAIL's or OWNER_APPLE_SUB's (ownerBootstrap.ts).
 */
export async function signInWithIdentity(
  identity: VerifiedIdentity,
  { fullName, now = clockNow() }: { fullName?: string | null; now?: Date } = {}
): Promise<SignInResult> {
  const result = await signIn(identity, fullName)
  if (result.kind === 'blocked') return result
  await maybeBootstrapOwner(identity, result, now)
  return { kind: 'user', userId: result.userId }
}

/** A signed-in user also carries the email stored on their row, for the bootstrap only. */
type Found = { kind: 'user'; userId: string; email: string | null | undefined } | { kind: 'blocked' }

async function signIn(identity: VerifiedIdentity, fullName: string | null | undefined): Promise<Found> {
  const name = cleanName(fullName)
  // Only a provider-verified email is ours to keep or check (ADR 0078): an
  // unverified claim of a blocked address would otherwise refuse a stranger
  // (and reveal the block list), and once stored, get its real owner refused.
  const email = identity.emailVerified === true && identity.email ? identity.email : null
  const candidates = candidatesFor({ [identity.provider]: identity.sub, emails: [email] })
  const [blocked, account] = await Promise.all([
    findBlocked(candidates).then((rows) => isBlocked(candidates, rows)),
    findAccount(identity),
  ])

  if (account) return existing(account.user, blocked, name)
  if (blocked) return { kind: 'blocked' }

  try {
    const user = await prisma.user.create({
      data: {
        status: 'PENDING',
        name,
        email,
        accounts: { create: { provider: identity.provider, providerAccountId: identity.sub, email } },
      },
      select: { id: true },
    })
    return { kind: 'user', userId: user.id, email }
  } catch (error) {
    // Two first sign-ins racing (a double tap): the Account's unique index
    // let one win; this one signs into the winner's user.
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error
    const winner = await findAccount(identity)
    if (!winner) throw error
    return existing(winner.user, blocked, name)
  }
}

async function existing(
  user: { id: string; status: string; name: string | null; email?: string | null },
  blocked: boolean,
  name: string | null
): Promise<Found> {
  if (user.status === 'DELETED') return { kind: 'blocked' }
  if (blocked && user.status !== 'REMOVED') return { kind: 'blocked' }
  if (name && !user.name) await prisma.user.update({ where: { id: user.id }, data: { name } })
  return { kind: 'user', userId: user.id, email: user.email }
}

/**
 * The owner bootstrap (ADR 0110, Q1). Only verified emails count: the one in
 * this token, and the one stored at the first sign-in (stored only when
 * verified), since Apple may not send it again and Yoyo may have signed in
 * before OWNER_EMAIL was set. No match, no query: an ordinary sign-in costs
 * nothing extra. The result keeps its shape; only the user row changes.
 */
async function maybeBootstrapOwner(
  identity: VerifiedIdentity,
  result: { userId: string; email?: string | null },
  now: Date
): Promise<void> {
  const tokenEmail = identity.emailVerified === true ? identity.email : null
  const config = ownerConfig(process.env)
  if (!isOwnerIdentity({ sub: identity.sub, emails: [tokenEmail, result.email] }, config)) return
  await bootstrapOwner(result.userId, now)
}
