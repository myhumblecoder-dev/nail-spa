// A person deletes their own account (DELETE /api/v1/me; architecture §5.1,
// ADR 0040, 0041, 0105). One transaction, under the phone-claim lock and the
// user's row lock (the one their own bookings take):
//
//   upcoming visits CANCELLED by SYSTEM (through bookingService, so dayHold is
//   released the one way it ever is) · accounts, sessions, device tokens,
//   messages, Yoyo's notes and their own join request deleted · the words in
//   their vouch answers cleared · name, phone and email wiped, status DELETED.
//
// The row itself stays as a nameless tombstone so other members' invitedById,
// the tree and Yoyo's payments log keep pointing at something. Block-list
// rows are never touched: they have no link to the user, by design (ADR 0039).
//
// After the commit: Yoyo hears "Cancelled" for each visit that was given back,
// and the person's Apple tokens are revoked. Neither can undo the deletion;
// the revoke's outcome is kept in the Notice ledger.

import { prisma } from '@/lib/db'
import { getSettings } from '@/lib/settings'
import { cancelForRemoval } from '@/lib/bookingService'
import { CLAIM_LOCK } from '@/lib/accountLink'
import { notifyOwner } from '@/lib/notify'
import { noticeKey } from '@/lib/notices'
import { getProviders } from '@/lib/providers'

/** What the user row keeps of a person after deletion: nothing that names or reaches them. */
export const TOMBSTONE = {
  status: 'DELETED',
  name: null,
  email: null,
  phone: null,
  phoneVerifiedAt: null,
  smsOptedOutAt: null,
} as const

export type AppleRevokeOutcome = 'revoked' | 'failed' | 'not_apple'

export type Deleted = { ok: true; cancelled: { id: string; date: string }[]; appleRevoke: AppleRevokeOutcome }
export type DeleteRefused = { ok: false; status: 400 | 404; error: 'owner_cannot_delete' | 'not_found'; message: string }

const notFound = (): DeleteRefused => ({ ok: false, status: 404, error: 'not_found', message: "We couldn't find that account." })
// The owner bootstrap is inert once an owner has existed (ADR 0035), so a
// deleted owner would leave the studio ownerless for good. Until a handover
// exists, she can't do it in the app (issue #50).
const ownerRefused = (): DeleteRefused => ({
  ok: false,
  status: 400,
  error: 'owner_cannot_delete',
  message: "The studio owner's account can't be deleted in the app.",
})

export async function deleteAccount(
  userId: string,
  now: Date,
  opts: { appleAuthorizationCode?: string | null } = {}
): Promise<Deleted | DeleteRefused> {
  const { timezone } = await getSettings()

  const result = await prisma.$transaction(
    async (tx) => {
      // The claim lock first, as claimVerifiedPhone takes it: a link that
      // already read this member as ACTIVE finishes before we read, and one
      // that starts after sees the tombstone (no phone, so no holder).
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${CLAIM_LOCK})`
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR NO KEY UPDATE`
      const user = await tx.user.findUnique({
        where: { id: userId },
        select: { id: true, role: true, status: true, name: true, isDemo: true, accounts: { select: { provider: true } } },
      })
      if (!user || user.status === 'DELETED') return notFound()
      if (user.role === 'OWNER') return ownerRefused()

      const cancelled = await cancelForRemoval(tx, { id: user.id, isDemo: user.isDemo }, now, timezone)

      await tx.account.deleteMany({ where: { userId: user.id } })
      await tx.session.deleteMany({ where: { userId: user.id } })
      await tx.deviceToken.deleteMany({ where: { userId: user.id } })
      await tx.message.deleteMany({ where: { clientId: user.id } })
      await tx.clientNote.deleteMany({ where: { clientId: user.id } })
      // Their request holds the name they typed and the card built on it.
      await tx.joinRequest.deleteMany({ where: { requesterId: user.id } })
      // Their yes/no on someone else's request stays (that card's facts rest
      // on it); the words they wrote to Yoyo go, like their messages.
      await tx.joinConfirmation.updateMany({ where: { memberId: user.id, note: { not: null } }, data: { note: null } })
      await tx.user.update({ where: { id: user.id }, data: TOMBSTONE })

      return {
        ok: true as const,
        cancelled,
        name: user.name,
        hadApple: user.accounts.some((a) => a.provider === 'apple'),
      }
    },
    { timeout: 15_000, maxWait: 15_000 }
  )
  if (!result.ok) return result

  for (const visit of result.cancelled) {
    try {
      // Same key as a client's own cancel: a booking is cancelled once.
      await notifyOwner('owner_booking_cancelled', {
        key: noticeKey.ownerBookingCancelled(visit.id),
        data: { clientId: userId, clientName: result.name ?? 'A client', date: visit.date },
      })
    } catch (error) {
      console.error('[deletion] owner cancel notice failed', error instanceof Error ? error.message : String(error))
    }
  }

  const appleRevoke = result.hadApple ? await revokeApple(userId, now, opts.appleAuthorizationCode) : 'not_apple'
  return { ok: true, cancelled: result.cancelled, appleRevoke }
}

/**
 * Best effort by design (ADR 0041): the account is already gone, and the code
 * is single-use and short-lived, so there is no retry. The outcome goes in the
 * Notice ledger (`apple-revoke:<userId>`) with an error code only, so a
 * failure shows up in the health check rather than only in a log line.
 */
async function revokeApple(userId: string, now: Date, code: string | null | undefined): Promise<'revoked' | 'failed'> {
  let outcome: { ok: boolean; error?: string }
  if (!code) {
    outcome = { ok: false, error: 'no_code' }
  } else {
    try {
      outcome = await getProviders().appleRevoke.revoke(code, now)
    } catch {
      outcome = { ok: false, error: 'error' }
    }
  }
  if (!outcome.ok) console.error(`[deletion] Apple token revoke failed: ${outcome.error ?? 'unknown'}`)

  try {
    await prisma.notice.create({
      data: {
        key: noticeKey.appleRevoke(userId),
        channel: 'apple',
        status: outcome.ok ? 'sent' : 'failed',
        attempts: 1,
        sentAt: outcome.ok ? now : null,
        lastError: outcome.ok ? null : (outcome.error ?? 'unknown'),
      },
    })
  } catch (error) {
    console.error('[deletion] could not record the Apple revoke', error instanceof Error ? error.message : String(error))
  }
  return outcome.ok ? 'revoked' : 'failed'
}
