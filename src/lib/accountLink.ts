import { randomBytes } from 'node:crypto'
import { Prisma, type Role } from '@prisma/client'
import { prisma } from '@/lib/db'
import { hashToken, SESSION_TTL_MS } from '@/lib/apiAuth'
import { candidatesFor, findBlocked } from '@/lib/blocklist'
import { isBlocked, normalizePhone, OWNER_DEPTH, type MemberStatus } from '@/lib/membership'
import { notify } from '@/lib/notify'
import { noticeKey } from '@/lib/notices'

// What a proven phone number does to the person who proved it (architecture
// §2.4–2.5). The Twilio code has already been checked by the caller; from here
// the number is known to be in this person's hand.
//
// - A free number becomes theirs (ADR 0033); a phone change is the same step.
// - OWNER_PHONE, while no owner exists, makes them the owner (ADR 0035).
// - A number on an ACTIVE member merges an empty new user into that member:
//   the phone is the person (ADR 0031).
// - A blocked number, or one on a removed member, gives the neutral removed
//   outcome (ADR 0039, 0069, 0086).

export type ClaimCaller = { id: string; role: Role; status: MemberStatus; empty: boolean }
export type ClaimHolder = { id: string; status: MemberStatus }

export type ClaimDecision = 'verify' | 'bootstrap' | 'link' | 'removed' | 'unavailable' | 'in_use'

export function decidePhoneClaim(input: {
  caller: ClaimCaller
  /** Whoever holds the number now, the caller included; null when free. */
  holder: ClaimHolder | null
  blocked: boolean
  isOwnerPhone: boolean
  ownerExists: boolean
}): ClaimDecision {
  const { caller, holder, blocked, isOwnerPhone, ownerExists } = input
  const other = holder && holder.id !== caller.id ? holder : null

  // Holding a removed person's number is treated as being them. A newcomer
  // gets the same neutral screen as any refusal; an admitted member is never
  // removed by typing a number (only the owner removes): nothing changes.
  if (blocked || (other && (other.status === 'REMOVED' || other.status === 'DELETED'))) {
    return caller.status === 'PENDING' ? 'removed' : 'unavailable'
  }
  if (other) {
    const mergeable = caller.status === 'PENDING' && caller.role === 'CLIENT' && caller.empty
    return other.status === 'ACTIVE' && mergeable ? 'link' : 'in_use'
  }
  return isOwnerPhone && !ownerExists ? 'bootstrap' : 'verify'
}

/** What a user must not have to be merged away: anything at all they did here. */
export const EMPTY_USER_SELECT = {
  joinRequest: { select: { id: true } },
  inviteUsed: { select: { id: true } },
  _count: { select: { bookings: true, messages: true, invitesSent: true, notes: true, confirmationsAsked: true } },
} satisfies Prisma.UserSelect

type EmptyCheck = {
  joinRequest: { id: string } | null
  inviteUsed: { id: string } | null
  _count: { bookings: number; messages: number; invitesSent: number; notes: number; confirmationsAsked: number }
}

export function isEmptyUser(user: EmptyCheck): boolean {
  return !user.joinRequest && !user.inviteUsed && Object.values(user._count).every((n) => n === 0)
}

export type ClaimResult =
  | { kind: 'verified'; userId: string }
  | { kind: 'linked'; userId: string; token: string; expires: Date }
  | { kind: 'removed'; userId: string }
  | { kind: 'unavailable' }
  | { kind: 'in_use' }
  /** The caller vanished mid-flight (a racing link already merged them away). */
  | { kind: 'signed_out' }

// One lock for every phone claim. Claims are rare (once per person), so
// serialising them costs nothing and makes "no owner exists, so this one
// becomes owner" and "this user is still empty, so merge it" true at the
// moment of writing, not just at the moment of reading. Account deletion
// (deletion.ts) takes it too, so a link can't move a sign-in onto a member
// who is being deleted.
export const CLAIM_LOCK = 86_0033

/** Applies a proven number to `userId`. The code must already be approved. */
export async function claimVerifiedPhone(input: {
  userId: string
  phone: string
  name: string
  now: Date
  ownerPhone: string | null | undefined
}): Promise<ClaimResult> {
  const { userId, phone, name, now } = input
  const ownerPhone = input.ownerPhone ? normalizePhone(input.ownerPhone) : null
  const candidates = candidatesFor({ phone })
  const blocked = isBlocked(candidates, await findBlocked(candidates))

  const result = await claimInLock({ userId, phone, name, now, ownerPhone, blocked })
  if (result.kind !== 'linked') return result
  const { linkId, role, ...linked } = result
  await tellMember(linked.userId, linkId, role)
  return linked
}

type Linked = Extract<ClaimResult, { kind: 'linked' }>
/** Inside this file a link also carries the merged-away user's id and the member's role, for the notice. */
type InLockResult = Exclude<ClaimResult, Linked> | (Linked & { linkId: string; role: Role })

/**
 * Proof of the phone is proof of the person, but a stolen code would be too:
 * every link texts the number, and the owner's existing devices hear of it as
 * well (ADR 0086). After the commit, never inside the lock; a failed send is
 * in the Notice ledger and never undoes the link.
 */
async function tellMember(memberId: string, linkId: string, role: Role) {
  try {
    await notify(memberId, 'sign_in_added', { key: noticeKey.signInAdded(linkId), data: {} })
    if (role === 'OWNER') {
      await notify(memberId, 'owner_sign_in_added', { key: noticeKey.ownerSignInAdded(linkId), data: {} })
    }
  } catch (error) {
    console.error(`[phone/check] link notice failed: ${error instanceof Error ? error.message : String(error)}`)
  }
}

async function claimInLock({
  userId,
  phone,
  name,
  now,
  ownerPhone,
  blocked,
}: {
  userId: string
  phone: string
  name: string
  now: Date
  ownerPhone: string | null
  blocked: boolean
}): Promise<InLockResult> {
  try {
    return await prisma.$transaction(
      async (tx): Promise<InLockResult> => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(${CLAIM_LOCK})`

        const [caller, holder, ownerCount] = await Promise.all([
          tx.user.findUnique({ where: { id: userId }, select: { id: true, role: true, status: true, ...EMPTY_USER_SELECT } }),
          tx.user.findUnique({ where: { phone }, select: { id: true, status: true, name: true, role: true } }),
          tx.user.count({ where: { role: 'OWNER' } }),
        ])
        if (!caller || caller.status === 'DELETED') return { kind: 'signed_out' } as const

        const decision = decidePhoneClaim({
          caller: { id: caller.id, role: caller.role, status: caller.status, empty: isEmptyUser(caller) },
          holder,
          blocked,
          isOwnerPhone: phone === ownerPhone,
          ownerExists: ownerCount > 0,
        })

        switch (decision) {
          case 'verify': {
            // Re-proving one's own number keeps the name already on record,
            // as a link does; a new number takes the name typed with it.
            const keepName = holder?.id === userId && holder.name
            await tx.user.update({ where: { id: userId }, data: { phone, phoneVerifiedAt: now, ...(keepName ? {} : { name }) } })
            return { kind: 'verified', userId } as const
          }

          case 'bootstrap':
            await tx.user.update({
              where: { id: userId },
              data: {
                phone,
                phoneVerifiedAt: now,
                name,
                role: 'OWNER',
                status: 'ACTIVE',
                depth: OWNER_DEPTH,
                joinedVia: 'OWNER_BOOTSTRAP',
                invitedById: null,
                admittedAt: now,
              },
            })
            return { kind: 'verified', userId } as const

          case 'link': {
            const memberId = holder!.id
            // The new sign-in now belongs to the member; the empty user goes,
            // taking its sessions and device tokens with it (cascade). The app
            // registers its device again under the new session, so the
            // "new sign-in" push reaches only the member's existing devices.
            await tx.account.updateMany({ where: { userId }, data: { userId: memberId } })
            await tx.user.delete({ where: { id: userId } })
            // The member keeps the name Yoyo knows them by; the fresh code
            // re-proves the number.
            await tx.user.update({
              where: { id: memberId },
              data: { phoneVerifiedAt: now, ...(holder!.name ? {} : { name }) },
            })
            const token = randomBytes(32).toString('hex')
            const expires = new Date(now.getTime() + SESSION_TTL_MS)
            await tx.session.create({ data: { tokenHash: hashToken(token), userId: memberId, expires } })
            return { kind: 'linked', userId: memberId, token, expires, linkId: userId, role: holder!.role } as const
          }

          case 'removed':
            // The number is never stored: it is someone else's row, or a
            // blocked identity we must not hold in plaintext again.
            await tx.user.update({ where: { id: userId }, data: { status: 'REMOVED', removedAt: now, name } })
            return { kind: 'removed', userId } as const

          case 'unavailable':
            return { kind: 'unavailable' } as const

          case 'in_use':
            return { kind: 'in_use' } as const
        }
      },
      { timeout: 15_000, maxWait: 15_000 }
    )
  } catch (error) {
    // A write outside this lock (another route setting a phone) won the
    // unique index first: the number is taken.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return { kind: 'in_use' }
    throw error
  }
}
