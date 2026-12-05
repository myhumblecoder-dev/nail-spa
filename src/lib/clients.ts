// Yoyo's clients (S8.1): the list, a client's detail, the invite tree, her
// private notes and clear-pause. Owner routes only (requireOwner); everything
// here is owner-only data (ADR 0036). Notes never go to the model (ADR 0010).
//
// "A client" is a CLIENT who was admitted: ACTIVE, or REMOVED (kept for
// history and notes, ux §4.7). Not the owner, not a pending requester (their
// card is the request), not a deleted tombstone, not the App Review demo account.

import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db'
import { now } from '@/lib/clock'
import { getSettings } from '@/lib/settings'
import { todayInStudio } from '@/lib/studioTime'
import { clearPause } from '@/lib/booking'
import { cleanNote } from '@/lib/personName'
import {
  FORMER_CLIENT,
  OWNER_BOOKING_SELECT,
  OWNER_CLIENT_SELECT,
  ownerBookingDto,
  ownerClientDto,
  ownerNoteDto,
  type OwnerBookingDto,
  type OwnerClientDto,
  type OwnerNoteDto,
} from '@/lib/dto'

// The App Review demo account is not a real client (owner ruling): it is in no
// list or search, and its id is a 404 on every owner client route.
const CLIENT_WHERE = {
  role: 'CLIENT',
  status: { in: ['ACTIVE', 'REMOVED'] },
  isDemo: false,
} satisfies Prisma.UserWhereInput

export type ClientSort = 'name' | 'last_visit'

// ---- The list ---------------------------------------------------------------------

/** By name, any case. Only by name: there are no phone numbers (ADR 0110). */
export function filterClients(clients: OwnerClientDto[], q: string): OwnerClientDto[] {
  const query = q.trim().toLowerCase()
  if (!query) return clients
  return clients.filter((c) => c.name.toLowerCase().includes(query))
}

// Names can tie (two clients called the same, or differing only in case); the
// id then decides, so a re-read never swaps two rows (issue #151).
const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
const byName = (a: { id: string; name: string }, b: { id: string; name: string }) =>
  a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }) || byId(a, b)

export function sortClients(clients: OwnerClientDto[], sort: ClientSort): OwnerClientDto[] {
  const sorted = [...clients]
  if (sort === 'name') return sorted.sort(byName)
  // Most recent first; never visited at the end, by name.
  return sorted.sort((a, b) => {
    if (a.lastVisit === b.lastVisit) return byName(a, b)
    if (a.lastVisit === null) return 1
    if (b.lastVisit === null) return -1
    return b.lastVisit.localeCompare(a.lastVisit)
  })
}

/** Active clients, and removed ones apart (the collapsed "Removed" section, ux §4.7). */
export async function listClients(opts: { q: string; sort: ClientSort }): Promise<{
  clients: OwnerClientDto[]
  removed: OwnerClientDto[]
}> {
  const { timezone } = await getSettings()
  const today = todayInStudio(now(), timezone)
  const rows = await prisma.user.findMany({ where: CLIENT_WHERE, select: OWNER_CLIENT_SELECT })
  const all = sortClients(filterClients(rows.map((r) => ownerClientDto(r, today)), opts.q), opts.sort)
  return { clients: all.filter((c) => c.status === 'ACTIVE'), removed: all.filter((c) => c.status === 'REMOVED') }
}

// ---- One client -------------------------------------------------------------------

export type Voucher = {
  namedAs: string
  memberId: string | null
  memberName: string | null
  answer: 'YES' | 'NO' | null
  note: string | null
  respondedAt: string | null
}

export type ClientDetail = OwnerClientDto & {
  pauseClearedAt: string | null
  invitedBy: { id: string; name: string } | null
  invitees: { id: string; name: string; status: string; depth: number | null; joinedVia: string | null }[]
  /** Newest first. */
  notes: OwnerNoteDto[]
  /** Every visit, latest first. */
  history: OwnerBookingDto[]
  /** Who was named on their request and what they said; null unless they joined via request (ADR 0070). */
  vouchers: Voucher[] | null
}

export async function getClient(id: string): Promise<ClientDetail | null> {
  const row = await prisma.user.findFirst({
    where: { id, ...CLIENT_WHERE },
    select: {
      ...OWNER_CLIENT_SELECT,
      pauseClearedAt: true,
      invitees: {
        select: { id: true, name: true, status: true, depth: true, joinedVia: true },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
      },
      notes: { select: { id: true, body: true, createdAt: true, updatedAt: true }, orderBy: { createdAt: 'desc' } },
      joinRequest: {
        select: {
          confirmations: {
            select: { namedAs: true, memberId: true, member: { select: { name: true } }, answer: true, note: true, respondedAt: true },
            orderBy: { createdAt: 'asc' },
          },
        },
      },
    },
  })
  if (!row) return null

  const [{ timezone }, history] = await Promise.all([
    getSettings(),
    prisma.booking.findMany({
      where: { clientId: id },
      orderBy: [{ date: 'desc' }, { startMinute: 'desc' }],
      select: OWNER_BOOKING_SELECT,
    }),
  ])
  const today = todayInStudio(now(), timezone)

  return {
    ...ownerClientDto(row, today),
    pauseClearedAt: row.pauseClearedAt ? row.pauseClearedAt.toISOString() : null,
    invitedBy: row.invitedBy ? { id: row.invitedBy.id, name: row.invitedBy.name ?? FORMER_CLIENT } : null,
    invitees: row.invitees.map((i) => ({
      id: i.id,
      name: i.name ?? FORMER_CLIENT,
      status: i.status,
      depth: i.depth,
      joinedVia: i.joinedVia,
    })),
    notes: row.notes.map(ownerNoteDto),
    history: history.map(ownerBookingDto),
    vouchers:
      row.joinedVia === 'REQUEST' && row.joinRequest
        ? row.joinRequest.confirmations.map((c) => ({
            namedAs: c.namedAs,
            memberId: c.memberId,
            memberName: c.member?.name ?? null,
            answer: c.answer,
            note: cleanNote(c.note),
            respondedAt: c.respondedAt ? c.respondedAt.toISOString() : null,
          }))
        : null,
  }
}

// ---- The invite tree ----------------------------------------------------------------

export type TreeMember = {
  id: string
  name: string
  depth: number
  joinedVia: 'OWNER_BOOTSTRAP' | 'INVITE' | 'REQUEST' | null
  status: string
  invitedById: string | null
}

export type TreeNode = Omit<TreeMember, 'invitedById'> & { children: TreeNode[] }

/**
 * Nested by invitedBy. Each node keeps its stored depth, never its nesting
 * level (ADR 0070). The owner comes first; anyone with no inviter in the set
 * (a requester approved with no YES) is a root of their own after her.
 */
export function buildTree(members: TreeMember[]): TreeNode[] {
  const nodes = new Map<string, TreeNode>()
  for (const m of members) {
    nodes.set(m.id, { id: m.id, name: m.name, depth: m.depth, joinedVia: m.joinedVia, status: m.status, children: [] })
  }
  const roots: TreeNode[] = []
  for (const m of members) {
    const node = nodes.get(m.id)!
    const parent = m.invitedById && m.invitedById !== m.id ? nodes.get(m.invitedById) : undefined
    if (parent) parent.children.push(node)
    else roots.push(node)
  }
  const sortDeep = (list: TreeNode[]) => {
    list.sort(byName)
    for (const n of list) sortDeep(n.children)
  }
  sortDeep(roots)
  return roots.sort((a, b) => (a.depth === 0 ? -1 : b.depth === 0 ? 1 : 0))
}

/** Everyone ever admitted, removed and deleted included so no branch goes missing; not the App Review account. */
export async function inviteTree(): Promise<TreeNode[]> {
  const rows = await prisma.user.findMany({
    where: { depth: { not: null }, isDemo: false, status: { in: ['ACTIVE', 'REMOVED', 'DELETED'] } },
    select: { id: true, name: true, depth: true, joinedVia: true, status: true, invitedById: true },
  })
  return buildTree(rows.map((r) => ({ ...r, name: r.name ?? FORMER_CLIENT, depth: r.depth! })))
}

// ---- Clear pause ----------------------------------------------------------------------

/**
 * Resets the count and the pause together and records when (ADR 0006, 0088).
 * Under the client's row lock, the same one a no-show or their own booking
 * takes, so a clear and a no-show never interleave. Null: not an active client.
 */
export async function clearClientPause(
  id: string,
  at: Date = now(),
): Promise<{ id: string; noShowCount: number; bookingPaused: boolean; pauseClearedAt: string } | null> {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${id} FOR NO KEY UPDATE`
    const client = await tx.user.findFirst({ where: { id, role: 'CLIENT', status: 'ACTIVE', isDemo: false }, select: { id: true } })
    if (!client) return null
    const updated = await tx.user.update({
      where: { id },
      data: clearPause(at),
      select: { id: true, noShowCount: true, bookingPaused: true, pauseClearedAt: true },
    })
    return { ...updated, pauseClearedAt: updated.pauseClearedAt!.toISOString() }
  })
}

// ---- Notes ------------------------------------------------------------------------------

export const NOTE_MAX = 2000

/** Null when `clientId` is not a client. */
export async function addNote(clientId: string, body: string): Promise<OwnerNoteDto | null> {
  const client = await prisma.user.findFirst({ where: { id: clientId, ...CLIENT_WHERE }, select: { id: true } })
  if (!client) return null
  return ownerNoteDto(await prisma.clientNote.create({ data: { clientId, body } }))
}

/** Null when there is no such note. */
export async function updateNote(id: string, body: string): Promise<OwnerNoteDto | null> {
  // One scoped write whose count decides, not a read then a write: a note
  // deleted in between by another request is a 404, never a P2025 500.
  const { count } = await prisma.clientNote.updateMany({ where: noteWhere(id), data: { body } })
  if (count === 0) return null
  const note = await prisma.clientNote.findUnique({ where: { id } })
  return note ? ownerNoteDto(note) : null
}

/** False when there is no such note. */
export async function deleteNote(id: string): Promise<boolean> {
  const { count } = await prisma.clientNote.deleteMany({ where: noteWhere(id) })
  return count > 0
}

/** A note on someone who is a client by CLIENT_WHERE: never the demo account's. */
const noteWhere = (id: string) => ({ id, client: CLIENT_WHERE }) satisfies Prisma.ClientNoteWhereInput
