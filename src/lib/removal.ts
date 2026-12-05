// Yoyo removes a client (architecture §5.5). One transaction, under the
// client's row lock (the same one their own bookings take, so a booking can't
// commit between the cancel and the status change):
//
//   status REMOVED + removedAt · upcoming visits CANCELLED by SYSTEM (through
//   bookingService, so dayHold is released the one way it ever is) · every
//   session and device token deleted · BlockedIdentity rows for every email
//   and every Apple sub (HMACs, ADR 0039), never a phone (ADR 0110).
//
// Nothing is sent (ADR 0110): their devices are gone and they have no thread;
// the neutral stage screen is their record. Nobody else is touched: the
// inviter and the people the removed member invited stay exactly as they were.

import { prisma } from '@/lib/db'
import { now } from '@/lib/clock'
import { getSettings } from '@/lib/settings'
import { cancelForRemoval } from '@/lib/bookingService'
import { candidatesFor } from '@/lib/blocklist'
import type { BlockEntry } from '@/lib/membership'

type Identity = {
  email: string | null
  accounts: { provider: string; providerAccountId: string; email: string | null }[]
}

/** Every identity the member signed in with, as block-list entries. */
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
  add(candidatesFor({ emails: [user.email, ...user.accounts.map((a) => a.email)] }))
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
      return { ok: true as const, client: { id: user.id, removedAt: user.removedAt ?? at }, cancelled: [] }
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
    return { ok: true as const, client: { id: user.id, removedAt: at }, cancelled }
  })
  if (!result.ok) return result

  return {
    ok: true,
    client: { id: result.client.id, status: 'REMOVED', removedAt: result.client.removedAt.toISOString() },
    cancelled: result.cancelled,
  }
}
