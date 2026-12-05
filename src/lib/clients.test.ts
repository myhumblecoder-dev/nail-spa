import { describe, it, expect, vi, beforeEach } from 'vitest'
import { prisma } from '@/lib/db'
import type { OwnerClientDto } from '@/lib/dto'
import {
  addNote,
  buildTree,
  clearClientPause,
  deleteNote,
  filterClients,
  getClient,
  listClients,
  sortClients,
  updateNote,
  type TreeMember,
} from './clients'

vi.mock('@/lib/db', () => ({
  prisma: {
    $transaction: vi.fn(),
    $queryRaw: vi.fn(),
    settings: { upsert: vi.fn() },
    user: { findMany: vi.fn(), findFirst: vi.fn(), update: vi.fn() },
    booking: { findMany: vi.fn() },
    clientNote: { create: vi.fn(), findUnique: vi.fn(), updateMany: vi.fn(), deleteMany: vi.fn() },
  },
}))
vi.mock('@/lib/clock', () => ({ now: () => new Date('2026-12-01T15:00:00Z') }))

const db = vi.mocked(prisma, true)
const AT = new Date('2026-12-01T15:00:00Z')

const summary = (over: Partial<OwnerClientDto>): OwnerClientDto => ({
  id: 'x',
  name: 'X',
  status: 'ACTIVE',
  levelLabel: 'Friend',
  depth: 1,
  joinedVia: 'INVITE',
  memberSince: null,
  removedAt: null,
  lastVisit: null,
  nextVisit: null,
  noShowCount: 0,
  bookingPaused: false,
  ...over,
})

const kara = summary({ id: 'persona_l1', name: 'Kara Lee', lastVisit: '2026-11-01' })
const mia = summary({ id: 'persona_l2', name: 'Mia Chen', lastVisit: '2026-11-24' })
const abby = summary({ id: 'c_abby', name: 'abby Stone', lastVisit: null })

beforeEach(() => {
  vi.resetAllMocks()
  db.settings.upsert.mockResolvedValue({ timezone: 'America/New_York' } as never)
  db.$transaction.mockImplementation((async (fn: (tx: typeof prisma) => Promise<unknown>) => fn(prisma)) as never)
  db.$queryRaw.mockResolvedValue([] as never)
})

describe('filterClients', () => {
  it('matches the name, ignoring case', () => {
    expect(filterClients([kara, mia, abby], 'mIa').map((c) => c.id)).toEqual(['persona_l2'])
  })

  it('searches by name only: digits never find a client, even one whose row still holds a phone (ADR 0110)', () => {
    const legacy = { ...mia, phone: '+15555550102' } as OwnerClientDto
    expect(filterClients([kara, legacy, abby], '(555) 555-0102')).toEqual([])
    expect(filterClients([kara, legacy, abby], '0102')).toEqual([])
    expect(filterClients([kara, legacy, abby], '555')).toEqual([])
  })

  it('an empty query is everyone', () => {
    expect(filterClients([kara, mia], '  ')).toEqual([kara, mia])
  })
})

describe('sortClients', () => {
  it('name: alphabetical, ignoring case', () => {
    expect(sortClients([mia, kara, abby], 'name').map((c) => c.name)).toEqual(['abby Stone', 'Kara Lee', 'Mia Chen'])
  })

  it('last_visit: most recent first, never-visited last', () => {
    expect(sortClients([abby, kara, mia], 'last_visit').map((c) => c.id)).toEqual(['persona_l2', 'persona_l1', 'c_abby'])
  })

  // Two clients can share a name (issue #151): the id decides, so a re-read
  // never swaps them, whatever order the database returned them in.
  it('same name: the id breaks the tie, whichever order they came in', () => {
    const a = summary({ id: 'c_a', name: 'Sam Lee', lastVisit: '2026-11-01' })
    const b = summary({ id: 'c_b', name: 'sam lee', lastVisit: '2026-11-01' })
    for (const sort of ['name', 'last_visit'] as const) {
      expect(sortClients([a, b], sort).map((c) => c.id)).toEqual(['c_a', 'c_b'])
      expect(sortClients([b, a], sort).map((c) => c.id)).toEqual(['c_a', 'c_b'])
    }
    const never = [summary({ id: 'c_b', name: 'Sam Lee' }), summary({ id: 'c_a', name: 'Sam Lee' })]
    expect(sortClients(never, 'last_visit').map((c) => c.id)).toEqual(['c_a', 'c_b'])
  })
})

describe('listClients', () => {
  const row = (id: string, name: string, status: string, removedAt: Date | null = null) => ({
    id,
    name,
    status,
    depth: 2,
    joinedVia: 'INVITE',
    admittedAt: null,
    removedAt,
    noShowCount: 0,
    bookingPaused: false,
    isDemo: false,
    invitedBy: { id: 'persona_l1', name: 'Kara Lee' },
    bookings: [],
  })

  it('reads clients only (never the owner, a pending requester, a deleted tombstone or the App Review demo account), active and removed split', async () => {
    db.user.findMany.mockResolvedValue([
      row('persona_l2', 'Mia Chen', 'ACTIVE'),
      row('persona_removed', 'Rae', 'REMOVED', new Date('2026-11-11T00:00:00Z')),
      row('persona_l1', 'Kara Lee', 'ACTIVE'),
    ] as never)
    const result = await listClients({ q: '', sort: 'name' })
    expect(db.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { role: 'CLIENT', status: { in: ['ACTIVE', 'REMOVED'] }, isDemo: false } }),
    )
    expect(result.clients.map((c) => c.id)).toEqual(['persona_l1', 'persona_l2'])
    expect(result.removed.map((c) => c.id)).toEqual(['persona_removed'])
  })
})

describe('buildTree (ADR 0070)', () => {
  const m = (id: string, invitedById: string | null, depth: number, joinedVia: TreeMember['joinedVia'] = 'INVITE'): TreeMember => ({
    id,
    name: id,
    depth,
    joinedVia,
    status: 'ACTIVE',
    invitedById,
  })

  it('nests by invitedBy under the owner', () => {
    const tree = buildTree([m('owner', null, 0, 'OWNER_BOOTSTRAP'), m('kara', 'owner', 1), m('mia', 'kara', 2)])
    expect(tree).toEqual([
      {
        id: 'owner',
        name: 'owner',
        depth: 0,
        joinedVia: 'OWNER_BOOTSTRAP',
        status: 'ACTIVE',
        children: [
          {
            id: 'kara',
            name: 'kara',
            depth: 1,
            joinedVia: 'INVITE',
            status: 'ACTIVE',
            children: [{ id: 'mia', name: 'mia', depth: 2, joinedVia: 'INVITE', status: 'ACTIVE', children: [] }],
          },
        ],
      },
    ])
  })

  it('shows the stored depth, not the nesting level: a requester confirmed by a level-2 member nests three deep but is depth 2', () => {
    const tree = buildTree([
      m('owner', null, 0, 'OWNER_BOOTSTRAP'),
      m('kara', 'owner', 1),
      m('mia', 'kara', 2),
      m('jamie', 'mia', 2, 'REQUEST'),
    ])
    const jamie = tree[0].children[0].children[0].children[0]
    expect(jamie).toMatchObject({ id: 'jamie', depth: 2, joinedVia: 'REQUEST' })
  })

  it('a requester approved with no YES has no inviter: a root of their own after the owner, not an orphan lost', () => {
    const tree = buildTree([m('pat', null, 2, 'REQUEST'), m('owner', null, 0, 'OWNER_BOOTSTRAP')])
    expect(tree.map((n) => n.id)).toEqual(['owner', 'pat'])
  })

  it('children in name order', () => {
    const tree = buildTree([m('owner', null, 0, 'OWNER_BOOTSTRAP'), m('zed', 'owner', 1), m('amy', 'owner', 1)])
    expect(tree[0].children.map((c) => c.id)).toEqual(['amy', 'zed'])
  })

  it('children with the same name in id order, whichever order they came in (issue #151)', () => {
    const twin = (id: string): TreeMember => ({ ...m(id, 'owner', 1), name: 'Sam Lee' })
    const owner = m('owner', null, 0, 'OWNER_BOOTSTRAP')
    expect(buildTree([owner, twin('c_b'), twin('c_a')])[0].children.map((c) => c.id)).toEqual(['c_a', 'c_b'])
    expect(buildTree([owner, twin('c_a'), twin('c_b')])[0].children.map((c) => c.id)).toEqual(['c_a', 'c_b'])
  })

  it('roots after the owner with the same name in id order too', () => {
    const root = (id: string): TreeMember => ({ ...m(id, null, 2, 'REQUEST'), name: 'Pat' })
    const owner = m('owner', null, 0, 'OWNER_BOOTSTRAP')
    expect(buildTree([root('c_b'), owner, root('c_a')]).map((n) => n.id)).toEqual(['owner', 'c_a', 'c_b'])
  })
})

describe('getClient', () => {
  const detailRow = {
    id: 'persona_l2',
    name: 'Mia Chen',
    phone: '+15555550102',
    status: 'ACTIVE',
    depth: 2,
    joinedVia: 'INVITE',
    admittedAt: new Date('2026-09-02T12:00:00Z'),
    removedAt: null,
    noShowCount: 2,
    bookingPaused: true,
    pauseClearedAt: null,
    isDemo: false,
    invitedBy: { id: 'persona_l1', name: 'Kara Lee' },
    bookings: [],
    invitees: [{ id: 'c_lee', name: 'Lee Wong', status: 'ACTIVE', depth: 2, joinedVia: 'INVITE' }],
    notes: [
      { id: 'note_mia', body: 'Prefers almond.', createdAt: new Date('2026-11-24T12:00:00Z'), updatedAt: new Date('2026-11-24T12:00:00Z') },
    ],
    joinRequest: null,
  }

  it('is null for anyone who is not a client (owner, pending, deleted, the App Review demo account, unknown)', async () => {
    db.user.findFirst.mockResolvedValue(null)
    expect(await getClient('persona_owner')).toBeNull()
    expect(db.user.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'persona_owner', role: 'CLIENT', status: { in: ['ACTIVE', 'REMOVED'] }, isDemo: false } }),
    )
  })

  it('header, notes, invitedBy, invitees, history and the no-show state', async () => {
    db.user.findFirst.mockResolvedValue(detailRow as never)
    db.booking.findMany.mockResolvedValue([
      {
        id: 'bk_mia_no_show_2',
        clientId: 'persona_l2',
        client: { name: 'Mia Chen' },
        date: '2026-11-17',
        startMinute: 720,
        serviceName: 'Gel manicure',
        durationMinutes: 60,
        priceCents: 4500,
        status: 'NO_SHOW',
        paidAt: null,
      },
    ] as never)
    const detail = await getClient('persona_l2')
    expect(detail).toMatchObject({
      id: 'persona_l2',
      levelLabel: 'Friend of Kara Lee',
      noShowCount: 2,
      bookingPaused: true,
      pauseClearedAt: null,
      invitedBy: { id: 'persona_l1', name: 'Kara Lee' },
      invitees: [{ id: 'c_lee', name: 'Lee Wong', status: 'ACTIVE', depth: 2, joinedVia: 'INVITE' }],
      notes: [{ id: 'note_mia', body: 'Prefers almond.' }],
      history: [{ id: 'bk_mia_no_show_2', status: 'NO_SHOW' }],
      vouchers: null,
    })
    // The row still holds a legacy phone; Yoyo's view never shows it (ADR 0110).
    expect(detail).not.toHaveProperty('phone')
    expect(db.booking.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { clientId: 'persona_l2' }, orderBy: [{ date: 'desc' }, { startMinute: 'desc' }] }),
    )
    // Two invitees with the same name keep their places between reads (issue #151).
    const select = db.user.findFirst.mock.calls[0][0]!.select as { invitees: { orderBy: unknown } }
    expect(select.invitees.orderBy).toEqual([{ name: 'asc' }, { id: 'asc' }])
  })

  it('an approved requester shows who vouched (ADR 0070)', async () => {
    db.user.findFirst.mockResolvedValue({
      ...detailRow,
      joinedVia: 'REQUEST',
      joinRequest: {
        confirmations: [
          {
            namedAs: 'Kara Lee',
            memberId: 'persona_l1',
            member: { name: 'Kara Lee' },
            answer: 'YES',
            note: 'Gym friend.',
            respondedAt: new Date('2026-11-28T12:00:00Z'),
          },
          { namedAs: 'Jen S.', memberId: null, member: null, answer: null, note: null, respondedAt: null },
        ],
      },
    } as never)
    db.booking.findMany.mockResolvedValue([] as never)
    const detail = await getClient('persona_l2')
    expect(detail?.levelLabel).toBe('via request (confirmed by Kara Lee)')
    expect(detail?.vouchers).toEqual([
      { namedAs: 'Kara Lee', memberId: 'persona_l1', memberName: 'Kara Lee', answer: 'YES', note: 'Gym friend.', respondedAt: '2026-11-28T12:00:00.000Z' },
      { namedAs: 'Jen S.', memberId: null, memberName: null, answer: null, note: null, respondedAt: null },
    ])
  })

  it("a voucher's note loses bidi and invisible characters; only-hidden is no note (#166 review)", async () => {
    const vouch = (note: string) => ({
      namedAs: 'Kara Lee',
      memberId: 'persona_l1',
      member: { name: 'Kara Lee' },
      answer: 'YES',
      note,
      respondedAt: new Date('2026-11-28T12:00:00Z'),
    })
    db.user.findFirst.mockResolvedValue({
      ...detailRow,
      joinedVia: 'REQUEST',
      joinRequest: { confirmations: [vouch('\u202EGym\u200B friend.'), vouch('\u200B\u3164')] },
    } as never)
    db.booking.findMany.mockResolvedValue([] as never)
    const detail = await getClient('persona_l2')
    expect(detail?.vouchers?.map((v) => v.note)).toEqual(['Gym friend.', null])
  })
})

describe('clearClientPause (ADR 0006, 0088)', () => {
  it("under the client's row lock, resets the count AND the pause and records when", async () => {
    db.user.findFirst.mockResolvedValue({ id: 'persona_l2' } as never)
    db.user.update.mockResolvedValue({ id: 'persona_l2', noShowCount: 0, bookingPaused: false, pauseClearedAt: AT } as never)
    const result = await clearClientPause('persona_l2', AT)
    const [strings] = db.$queryRaw.mock.calls[0] as unknown as [TemplateStringsArray]
    expect(strings.join('?')).toMatch(/FOR NO KEY UPDATE/)
    expect(db.user.update).toHaveBeenCalledWith({
      where: { id: 'persona_l2' },
      data: { noShowCount: 0, bookingPaused: false, pauseClearedAt: AT },
      select: { id: true, noShowCount: true, bookingPaused: true, pauseClearedAt: true },
    })
    expect(result).toEqual({ id: 'persona_l2', noShowCount: 0, bookingPaused: false, pauseClearedAt: AT.toISOString() })
  })

  it('is null (404) for anyone who is not an active client', async () => {
    db.user.findFirst.mockResolvedValue(null)
    expect(await clearClientPause('persona_owner', AT)).toBeNull()
    expect(db.user.findFirst).toHaveBeenCalledWith({
      where: { id: 'persona_owner', role: 'CLIENT', status: 'ACTIVE', isDemo: false },
      select: { id: true },
    })
    expect(db.user.update).not.toHaveBeenCalled()
  })
})

describe('notes', () => {
  const note = { id: 'n1', clientId: 'persona_l2', body: 'Hi', createdAt: AT, updatedAt: AT }

  it('adds a note to a client (removed clients keep theirs and can get more)', async () => {
    db.user.findFirst.mockResolvedValue({ id: 'persona_l2' } as never)
    db.clientNote.create.mockResolvedValue(note as never)
    expect(await addNote('persona_l2', 'Hi')).toEqual({ id: 'n1', body: 'Hi', createdAt: AT.toISOString(), updatedAt: AT.toISOString() })
    expect(db.user.findFirst).toHaveBeenCalledWith({
      where: { id: 'persona_l2', role: 'CLIENT', status: { in: ['ACTIVE', 'REMOVED'] }, isDemo: false },
      select: { id: true },
    })
    expect(db.clientNote.create).toHaveBeenCalledWith({ data: { clientId: 'persona_l2', body: 'Hi' } })
  })

  it('no note on someone who is not a client', async () => {
    db.user.findFirst.mockResolvedValue(null)
    expect(await addNote('persona_owner', 'Hi')).toBeNull()
    expect(db.clientNote.create).not.toHaveBeenCalled()
  })

  const scoped = (id: string) => ({
    id,
    client: { role: 'CLIENT', status: { in: ['ACTIVE', 'REMOVED'] }, isDemo: false },
  })

  it("edits a client's note in one scoped write, then answers it", async () => {
    db.clientNote.updateMany.mockResolvedValue({ count: 1 } as never)
    db.clientNote.findUnique.mockResolvedValue({ ...note, body: 'Edited' } as never)
    expect(await updateNote('n1', 'Edited')).toMatchObject({ id: 'n1', body: 'Edited' })
    expect(db.clientNote.updateMany).toHaveBeenCalledWith({ where: scoped('n1'), data: { body: 'Edited' } })
  })

  it('deletes in one scoped write', async () => {
    db.clientNote.deleteMany.mockResolvedValue({ count: 1 } as never)
    expect(await deleteNote('n1')).toBe(true)
    expect(db.clientNote.deleteMany).toHaveBeenCalledWith({ where: scoped('n1') })
  })

  it('an unknown note, or one deleted by a concurrent request, is null / false (a 404), never a P2025 500', async () => {
    db.clientNote.updateMany.mockResolvedValue({ count: 0 } as never)
    db.clientNote.deleteMany.mockResolvedValue({ count: 0 } as never)
    expect(await updateNote('nope', 'x')).toBeNull()
    expect(await deleteNote('nope')).toBe(false)

    // Edited, then deleted by another request before it could be read back.
    db.clientNote.updateMany.mockResolvedValue({ count: 1 } as never)
    db.clientNote.findUnique.mockResolvedValue(null)
    expect(await updateNote('n1', 'x')).toBeNull()
  })
})
