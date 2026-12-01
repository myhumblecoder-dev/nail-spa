import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db'
import { candidatesFor, findBlocked } from '@/lib/blocklist'
import { isBlocked } from '@/lib/membership'
import type { VerifiedIdentity } from '@/lib/identity'

// Turns a verified provider identity into our user (architecture §2.3–2.4).
// Identity is (provider, sub) on Account and nothing else: never the email
// (ADR 0030). Linking two providers to one person happens at the phone step
// (ADR 0031), not here.

export type SignInResult = { kind: 'user'; userId: string } | { kind: 'blocked' }

const ACCOUNT_USER = { user: { select: { id: true, status: true, name: true } } } as const

function cleanName(fullName: string | null | undefined): string | null {
  const name = fullName?.trim().replace(/\s+/g, ' ')
  return name ? name : null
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
 */
export async function signInWithIdentity(
  identity: VerifiedIdentity,
  { fullName }: { fullName?: string | null } = {}
): Promise<SignInResult> {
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
    return { kind: 'user', userId: user.id }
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
  user: { id: string; status: string; name: string | null },
  blocked: boolean,
  name: string | null
): Promise<SignInResult> {
  if (user.status === 'DELETED') return { kind: 'blocked' }
  if (blocked && user.status !== 'REMOVED') return { kind: 'blocked' }
  if (name && !user.name) await prisma.user.update({ where: { id: user.id }, data: { name } })
  return { kind: 'user', userId: user.id }
}
