// A person deletes their own account (DELETE /api/v1/me; architecture §5.1,
// ADR 0040, 0041, 0105). One transaction, under the user's row lock (the one
// their own bookings take, and the owner bootstrap takes):
//
//   upcoming visits CANCELLED by SYSTEM (through bookingService, so dayHold is
//   released the one way it ever is) · accounts, sessions, device tokens,
//   messages, Yoyo's notes and their own join request deleted · the words in
//   their vouch answers cleared · the invite they joined with unbound from
//   them (still used) · name, email and any legacy phone wiped, status
//   DELETED.
//
// The row itself stays as a nameless tombstone so other members' invitedById,
// the tree and Yoyo's payments log keep pointing at something. Block-list
// rows are never touched: they have no link to the user, by design (ADR 0039).
//
// After the commit Yoyo hears "Cancelled" for each visit that was given back.
// The person's Apple tokens are revoked by the route in after(), once the
// answer is sent (revokeAppleTokens): it can't undo the deletion, and its
// outcome is kept in the Notice ledger.

import { prisma } from '@/lib/db'
import { getSettings } from '@/lib/settings'
import { cancelForRemoval } from '@/lib/bookingService'
import { notifyOwner } from '@/lib/notify'
import { MAX_ATTEMPTS, noticeKey } from '@/lib/notices'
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

/**
 * `appleRevokeDue`: the person signed in with Apple, so the route runs
 * revokeAppleTokens after answering, with `appleSub`, their Account's Apple
 * sub (read here: the Account row is gone once the transaction commits).
 */
export type Deleted = { ok: true; cancelled: { id: string; date: string }[]; appleRevokeDue: boolean; appleSub: string | null }
export type DeleteRefused = { ok: false; status: 400 | 404; error: 'owner_cannot_delete' | 'not_found'; message: string }

const notFound = (): DeleteRefused => ({ ok: false, status: 404, error: 'not_found', message: "We couldn't find that account." })
// The owner bootstrap is inert while any OWNER row exists, a tombstone
// included (ADR 0110), so a deleted owner would leave the studio ownerless
// for good. Until a handover
// exists, she can't do it in the app (issue #50).
const ownerRefused = (): DeleteRefused => ({
  ok: false,
  status: 400,
  error: 'owner_cannot_delete',
  message: "The studio owner's account can't be deleted in the app.",
})

export async function deleteAccount(userId: string, now: Date): Promise<Deleted | DeleteRefused> {
  const { timezone } = await getSettings()

  const result = await prisma.$transaction(
    async (tx) => {
      // The row lock alone (ADR 0110: no phone step, so no claim lock). The
      // owner bootstrap locks this row too before it promotes: either it
      // commits first and we read an OWNER and refuse, or it waits and then
      // reads DELETED and promotes nothing.
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR NO KEY UPDATE`
      const user = await tx.user.findUnique({
        where: { id: userId },
        select: { id: true, role: true, status: true, name: true, isDemo: true, accounts: { select: { provider: true, providerAccountId: true } } },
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
      // The invite they joined with stays used (the inviter's list says
      // "joined"), but no longer points at them, nor holds a number from
      // before invites were links. inviteeName stays: it is the inviter's
      // own label.
      await tx.invite.updateMany({ where: { usedById: user.id }, data: { toPhone: '', usedById: null } })
      await tx.user.update({ where: { id: user.id }, data: TOMBSTONE })

      return {
        ok: true as const,
        cancelled,
        name: user.name,
        // One Apple Account per user: sign-in creates the user with it and
        // nothing links a second.
        appleSub: user.accounts.find((a) => a.provider === 'apple')?.providerAccountId ?? null,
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

  return { ok: true, cancelled: result.cancelled, appleRevokeDue: result.appleSub !== null, appleSub: result.appleSub }
}

/**
 * Revokes a deleted person's Apple tokens with the code the app sent. Run
 * after the deletion has committed (the route uses after()). Best effort by
 * design (ADR 0041): the account is already gone, and the code is single-use
 * and short-lived, so there is no retry. The outcome goes in the Notice ledger
 * (`apple-revoke:<userId>`) with an error code only; a failure is written as
 * spent (attempts = MAX_ATTEMPTS), so it stays visible but is never offered
 * for a retry that could not work (ADR 0105).
 *
 * `appleSub` is the deleted account's Apple sub: the provider revokes only if
 * the code's id_token names it, else records `sub_mismatch` (or
 * `id_token_missing` / `id_token_invalid`) and leaves that grant alone, so a
 * phone that switched Apple IDs never revokes someone else's (#175). Neither
 * sub is logged or stored.
 */
export async function revokeAppleTokens(
  userId: string,
  now: Date,
  code: string | null | undefined,
  appleSub: string
): Promise<'revoked' | 'failed'> {
  let outcome: { ok: boolean; error?: string }
  if (!code) {
    outcome = { ok: false, error: 'no_code' }
  } else {
    try {
      outcome = await getProviders().appleRevoke.revoke(code, now, appleSub)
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
        attempts: outcome.ok ? 1 : MAX_ATTEMPTS,
        sentAt: outcome.ok ? now : null,
        lastError: outcome.ok ? null : (outcome.error ?? 'unknown'),
      },
    })
  } catch (error) {
    console.error('[deletion] could not record the Apple revoke', error instanceof Error ? error.message : String(error))
  }
  return outcome.ok ? 'revoked' : 'failed'
}
