// Yoyo removes a client (architecture §5.5). One transaction, under the
// client's row lock (the same one their own bookings take, so a booking can't
// commit between the cancel and the status change):
//
//   status REMOVED + removedAt · upcoming visits CANCELLED by SYSTEM (through
//   bookingService, so dayHold is released the one way it ever is) · every
//   session and device token deleted · BlockedIdentity rows for the phone,
//   every email and every Apple sub (HMACs, ADR 0039, 0110).
//
// Then one neutral text, after the commit. Nobody else is touched: the inviter
// and the people the removed member invited stay exactly as they were.

import { prisma } from '@/lib/db'
import { now } from '@/lib/clock'
import { getSettings } from '@/lib/settings'
import { cancelForRemoval } from '@/lib/bookingService'
import { candidatesFor } from '@/lib/blocklist'
import { notify } from '@/lib/notify'
import { noticeKey } from '@/lib/notices'
import type { BlockEntry } from '@/lib/membership'

type Identity = {
  phone: string | null
  email: string | null
  accounts: { provider: string; providerAccountId: string; email: string | null }[]
}

/** Every identity the member signed in or verified with, as block-list entries. */
export function blockEntriesFor(user: Identity): BlockEntry[] {
  const seen = new Set<string>()
  const out: BlockEntry[] = []
  const add = (entries: BlockEntry[]) => {
    for (const e of entries) {
      const key = `${e.kind}:${e.valueHmac}`
      if (seen.has(key)) continue
      seen.add(key)
      out.push(e)
    }
  }
  add(candidatesFor({ phone: user.phone, emails: [user.email, ...user.accounts.map((a) => a.email)] }))
  // candidatesFor takes one sub per provider; a member may have linked two.
  // Only Apple subs are blocked: an old 'google' account row (ADR 0110) can no
  // longer sign in, so blocking it would protect nothing.
  for (const a of user.accounts) {
    if (a.provider === 'apple') add(candidatesFor({ apple: a.providerAccountId }))
  }
  return out
}

export type Removed = {
  ok: true
  client: { id: string; status: 'REMOVED'; removedAt: string }
  cancelled: { id: string; date: string }[]
}
export type RemoveRefused = { ok: false; status: 400 | 404; error: string; message: string }

const notFound = (): RemoveRefused => ({ ok: false, status: 404, error: 'not_found', message: "We couldn't find that client." })
const isOwner = (): RemoveRefused => ({
  ok: false,
  status: 400,
  error: 'cannot_remove_owner',
  message: "You can't remove yourself.",
})

export async function removeClient(clientId: string, at: Date = now()): Promise<Removed | RemoveRefused> {
  const { timezone } = await getSettings()

  const result = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${clientId} FOR NO KEY UPDATE`
    const user = await tx.user.findUnique({
      where: { id: clientId },
      select: {
        id: true,
        role: true,
        status: true,
        name: true,
        phone: true,
        email: true,
        isDemo: true,
        removedAt: true,
        accounts: { select: { provider: true, providerAccountId: true, email: true } },
      },
    })
    // A deleted account has nothing left to block; a person never admitted is
    // declined through their request, not removed (owner ruling); the App
    // Review demo account is not a real client.
    if (!user || user.status === 'DELETED' || user.status === 'PENDING' || user.isDemo) return notFound()
    if (user.role === 'OWNER') return isOwner()
    if (user.status === 'REMOVED') {
      return { ok: true as const, sent: false, client: { id: user.id, removedAt: user.removedAt ?? at }, cancelled: [] }
    }

    const cancelled = await cancelForRemoval(tx, { id: user.id, isDemo: user.isDemo }, at, timezone)
    await tx.session.deleteMany({ where: { userId: user.id } })
    await tx.deviceToken.deleteMany({ where: { userId: user.id } })
    await tx.blockedIdentity.createMany({
      data: blockEntriesFor(user).map((e) => ({ ...e, name: user.name })),
      // The same identity may already be blocked (a shared family email).
      skipDuplicates: true,
    })
    await tx.user.update({ where: { id: user.id }, data: { status: 'REMOVED', removedAt: at } })
    return { ok: true as const, sent: true, client: { id: user.id, removedAt: at }, cancelled }
  })
  if (!result.ok) return result

  if (result.sent) {
    try {
      // "…your account has been closed and upcoming visits cancelled." One text
      // covers the cancellations too; the Notice ledger keeps the failure.
      await notify(result.client.id, 'removed', { key: noticeKey.removed(result.client.id), data: {} })
    } catch (error) {
      console.error('removal notice failed', error)
    }
  }
  return {
    ok: true,
    client: { id: result.client.id, status: 'REMOVED', removedAt: result.client.removedAt.toISOString() },
    cancelled: result.cancelled,
  }
}
