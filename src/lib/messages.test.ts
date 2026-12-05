import { describe, it, expect, vi, beforeEach } from 'vitest'
import { prisma } from '@/lib/db'
import { lockLiveUser } from '@/lib/liveUser'
import { notify, notifyOwner } from '@/lib/notify'
import type { OwnerThreadDto } from '@/lib/dto'
import {
  MESSAGE_PAGE,
  clientThread,
  countUnreadThreads,
  ownerReply,
  ownerThread,
  ownerThreads,
  postClientMessage,
  sortThreads,
} from './messages'

vi.mock('@/lib/db', () => ({
  prisma: {
    $transaction: vi.fn(),
    user: { findUnique: vi.fn(), findMany: vi.fn(), count: vi.fn() },
    message: { findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn(), updateMany: vi.fn() },
  },
}))
// The share-locked liveness check is proven on Postgres (src/lib/deletion.db.test.ts).
vi.mock('@/lib/liveUser', () => ({ lockLiveUser: vi.fn() }))
vi.mock('@/lib/notify', () => ({ notify: vi.fn(), notifyOwner: vi.fn() }))
vi.mock('@/lib/clock', () => ({ now: () => new Date('2026-12-01T15:00:00Z') }))

const db = vi.mocked(prisma, true)
const AT = new Date('2026-12-01T15:00:00Z')

// A row with fields no client DTO may carry, so a builder that spreads its
// input fails the exact-shape checks below.
const row = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  clientId: 'persona_l1',
  fromOwner: false,
  body: `body ${id}`,
  createdAt: new Date('2026-12-01T10:00:00Z'),
  readAt: null as Date | null,
  system: false,
  noticeKey: null as string | null,
  client: { phone: '+15555550101', notes: [{ body: 'private' }] },
  ...over,
})

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(prisma.$transaction).mockImplementation((async (fn: (tx: typeof prisma) => unknown) => fn(prisma)) as never)
  vi.mocked(lockLiveUser).mockResolvedValue(true)
  db.message.updateMany.mockResolvedValue({ count: 0 })
  db.message.findMany.mockResolvedValue([])
})

describe('clientThread', () => {
  it('returns the newest page, newest last, as client DTOs with nothing else on them', async () => {
    // The query reads newest first.
    db.message.findMany.mockResolvedValue([
      row('m2', { fromOwner: true, createdAt: new Date('2026-12-01T11:00:00Z'), readAt: AT }),
      row('m1'),
    ] as never)

    const result = await clientThread('persona_l1')

    expect(result).toEqual({
      ok: true,
      page: {
        messages: [
          { id: 'm1', body: 'body m1', fromOwner: false, system: false, createdAt: '2026-12-01T10:00:00.000Z' },
          { id: 'm2', body: 'body m2', fromOwner: true, system: false, createdAt: '2026-12-01T11:00:00.000Z' },
        ],
        hasMore: false,
      },
    })
    expect(db.message.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { clientId: 'persona_l1' },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: MESSAGE_PAGE + 1,
      })
    )
  })

  it('a system line (the in-app record, ADR 0110) says system: true, and never shows its notice key', async () => {
    db.message.findMany.mockResolvedValue([
      row('m3', { fromOwner: true, system: true, noticeKey: 'booking-confirm:b1', body: "You're booked for Fri 4 Dec at 10:30am — Gel manicure, $45." }),
    ] as never)

    const result = await clientThread('persona_l1')

    expect(result).toEqual({
      ok: true,
      page: {
        messages: [
          {
            id: 'm3',
            body: "You're booked for Fri 4 Dec at 10:30am — Gel manicure, $45.",
            fromOwner: true,
            system: true,
            createdAt: '2026-12-01T10:00:00.000Z',
          },
        ],
        hasMore: false,
      },
    })
    expect(JSON.stringify(result)).not.toContain('booking-confirm')
  })

  it('marks owner→client messages read, only in the caller’s own thread', async () => {
    await clientThread('persona_l1')

    expect(db.message.updateMany).toHaveBeenCalledWith({
      where: { clientId: 'persona_l1', fromOwner: true, readAt: null },
      data: { readAt: AT },
    })
  })

  it('pages: 50 at a time, and says when there are older ones', async () => {
    const rows = Array.from({ length: MESSAGE_PAGE + 1 }, (_, i) => row(`m${100 - i}`))
    db.message.findMany.mockResolvedValue(rows as never)

    const result = await clientThread('persona_l1')

    if (!result.ok) throw new Error('expected a page')
    expect(result.page.messages).toHaveLength(MESSAGE_PAGE)
    expect(result.page.hasMore).toBe(true)
    expect(result.page.messages.at(-1)!.id).toBe('m100')
    expect(result.page.messages[0].id).toBe(`m${100 - MESSAGE_PAGE + 1}`)
  })

  it('before=<id> reads older than that message, looked up only in the same thread', async () => {
    const cursor = new Date('2026-12-01T09:00:00Z')
    db.message.findFirst.mockResolvedValue({ id: 'm9', createdAt: cursor } as never)

    await clientThread('persona_l1', 'm9')

    expect(db.message.findFirst).toHaveBeenCalledWith({
      where: { id: 'm9', clientId: 'persona_l1' },
      select: { id: true, createdAt: true },
    })
    expect(db.message.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          clientId: 'persona_l1',
          OR: [{ createdAt: { lt: cursor } }, { createdAt: cursor, id: { lt: 'm9' } }],
        },
      })
    )
  })

  it("a before id from someone else's thread (or none at all) is one invalid_before", async () => {
    db.message.findFirst.mockResolvedValue(null)

    expect(await clientThread('persona_l1', 'msg_mia_1')).toEqual({ ok: false, error: 'invalid_before' })
    expect(db.message.findMany).not.toHaveBeenCalled()
  })

  it('a bad before marks nothing read: the 400 leaves the thread as it was (issue #113)', async () => {
    db.message.findFirst.mockResolvedValue(null)

    expect(await clientThread('persona_l1', 'nope')).toEqual({ ok: false, error: 'invalid_before' })
    expect(db.message.updateMany).not.toHaveBeenCalled()
  })
})

describe('postClientMessage', () => {
  it('stores nothing and tells nobody for a deleted account, checked under the user lock (review of PR #132)', async () => {
    vi.mocked(lockLiveUser).mockResolvedValue(false)

    await expect(postClientMessage({ id: 'persona_l1', name: 'Kara Lee' }, 'hi')).resolves.toBeNull()
    expect(lockLiveUser).toHaveBeenCalledWith(prisma, 'persona_l1')
    expect(db.message.create).not.toHaveBeenCalled()
    expect(notifyOwner).not.toHaveBeenCalled()
  })

  it('stores the message in the caller’s thread at clock.now() and pushes Yoyo with key message:<id>', async () => {
    db.message.create.mockResolvedValue(row('msg_new', { body: 'Can I do almond shape?' }) as never)

    const message = await postClientMessage({ id: 'persona_l1', name: 'Kara Lee' }, 'Can I do almond shape?')

    expect(message).toEqual({
      id: 'msg_new',
      body: 'Can I do almond shape?',
      fromOwner: false,
      system: false,
      createdAt: '2026-12-01T10:00:00.000Z',
    })
    expect(db.message.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: { clientId: 'persona_l1', fromOwner: false, body: 'Can I do almond shape?', createdAt: AT } })
    )
    expect(notifyOwner).toHaveBeenCalledWith('owner_new_message', {
      key: 'message:msg_new',
      data: { clientId: 'persona_l1', clientName: 'Kara Lee', text: 'Can I do almond shape?' },
    })
  })

  it('the message stands even if the push throws', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    db.message.create.mockResolvedValue(row('msg_new') as never)
    vi.mocked(notifyOwner).mockRejectedValue(new Error('boom'))

    await expect(postClientMessage({ id: 'persona_l1', name: 'Kara Lee' }, 'hi')).resolves.toMatchObject({ id: 'msg_new' })
  })
})

const threadRow = (over: Record<string, unknown> = {}) => ({
  id: 'persona_l1',
  name: 'Kara Lee',
  status: 'ACTIVE',
  phone: '+15555550101',
  messages: [{ body: 'Perfect, see you tomorrow!', fromOwner: false, system: false, createdAt: new Date('2026-12-01T10:00:00Z') }],
  _count: { messages: 1 },
  ...over,
})

describe('ownerThreads', () => {
  it('lists every client thread but the demo account’s, one row each, unread first', async () => {
    db.user.findMany.mockResolvedValue([
      threadRow({
        id: 'persona_l2',
        name: 'Mia Chen',
        messages: [{ body: 'Thanks!', fromOwner: true, system: false, createdAt: new Date('2026-12-01T12:00:00Z') }],
        _count: { messages: 0 },
      }),
      threadRow(),
    ] as never)

    const threads = await ownerThreads()

    expect(threads).toEqual([
      {
        clientId: 'persona_l1',
        clientName: 'Kara Lee',
        lastMessage: 'Perfect, see you tomorrow!',
        lastFromOwner: false,
        lastSystem: false,
        lastAt: '2026-12-01T10:00:00.000Z',
        unread: 1,
        canReply: true,
      },
      {
        clientId: 'persona_l2',
        clientName: 'Mia Chen',
        lastMessage: 'Thanks!',
        lastFromOwner: true,
        lastSystem: false,
        lastAt: '2026-12-01T12:00:00.000Z',
        unread: 0,
        canReply: true,
      },
    ])
    const args = db.user.findMany.mock.calls[0][0]!
    // Every thread with any message gets a row, system lines included: the
    // inbox is Yoyo's only way into a thread. The preview is the latest line a
    // person wrote (system sorts after), falling back to the latest system
    // line; system lines never count unread (ADR 0110).
    expect(args.where).toEqual({ role: 'CLIENT', isDemo: false, messages: { some: {} } })
    expect(args.select).toMatchObject({
      messages: {
        select: { body: true, fromOwner: true, system: true, createdAt: true },
        orderBy: [{ system: 'asc' }, { createdAt: 'desc' }, { id: 'desc' }],
        take: 1,
      },
      _count: { select: { messages: { where: { fromOwner: false, readAt: null, system: false } } } },
    })
    expect(args.select!.messages).not.toHaveProperty('where')
  })

  it('a thread with only system lines still gets a row, previewing its latest line, with nothing unread', async () => {
    db.user.findMany.mockResolvedValue([
      threadRow({
        messages: [
          { body: "You're booked for Fri 4 Dec at 10:30am — Gel manicure, $45.", fromOwner: true, system: true, createdAt: AT },
        ],
        _count: { messages: 0 },
      }),
    ] as never)

    // lastSystem (issue #161): the preview is the studio's record, not a line
    // Yoyo wrote, so the inbox must not label it "You: ...".
    expect(await ownerThreads()).toEqual([
      {
        clientId: 'persona_l1',
        clientName: 'Kara Lee',
        lastMessage: "You're booked for Fri 4 Dec at 10:30am — Gel manicure, $45.",
        lastFromOwner: true,
        lastSystem: true,
        lastAt: AT.toISOString(),
        unread: 0,
        canReply: true,
      },
    ])
  })

  it('a removed client’s thread is read-only; a long last message is cut to a preview', async () => {
    db.user.findMany.mockResolvedValue([
      threadRow({
        status: 'REMOVED',
        name: null,
        messages: [{ body: 'x'.repeat(300), fromOwner: false, system: false, createdAt: AT }],
      }),
    ] as never)

    const [thread] = await ownerThreads()

    expect(thread.canReply).toBe(false)
    expect(thread.clientName).toBe('Former client')
    expect(thread.lastMessage).toHaveLength(100)
  })
})

describe('sortThreads', () => {
  const t = (clientId: string, unread: number, lastAt: string): OwnerThreadDto => ({
    clientId,
    clientName: clientId,
    lastMessage: '',
    lastFromOwner: false,
    lastSystem: false,
    lastAt,
    unread,
    canReply: true,
  })

  it('unread threads first, then the most recent', () => {
    const sorted = sortThreads([
      t('old-read', 0, '2026-11-01T00:00:00.000Z'),
      t('new-read', 0, '2026-12-01T00:00:00.000Z'),
      t('old-unread', 2, '2026-10-01T00:00:00.000Z'),
      t('new-unread', 1, '2026-11-15T00:00:00.000Z'),
    ])
    expect(sorted.map((x) => x.clientId)).toEqual(['new-unread', 'old-unread', 'new-read', 'old-read'])
  })

  it('two threads with the same last time: the client id breaks the tie, whichever order they came in (issue #151)', () => {
    const at = '2026-12-01T00:00:00.000Z'
    expect(sortThreads([t('c_b', 0, at), t('c_a', 0, at)]).map((x) => x.clientId)).toEqual(['c_a', 'c_b'])
    expect(sortThreads([t('c_a', 0, at), t('c_b', 0, at)]).map((x) => x.clientId)).toEqual(['c_a', 'c_b'])
    expect(sortThreads([t('c_b', 1, at), t('c_a', 3, at)]).map((x) => x.clientId)).toEqual(['c_a', 'c_b'])
  })
})

describe('ownerThread', () => {
  it('a client’s thread with owner DTOs (readAt included), and marks client→owner read', async () => {
    db.user.findUnique.mockResolvedValue({ id: 'persona_l1', name: 'Kara Lee', role: 'CLIENT', status: 'ACTIVE' } as never)
    db.message.findMany.mockResolvedValue([row('m2', { fromOwner: true, readAt: AT }), row('m1', { readAt: AT })] as never)

    const result = await ownerThread('persona_l1')

    expect(result).toEqual({
      ok: true,
      thread: {
        client: { id: 'persona_l1', name: 'Kara Lee', canReply: true },
        messages: [
          { id: 'm1', body: 'body m1', fromOwner: false, system: false, createdAt: '2026-12-01T10:00:00.000Z', readAt: AT.toISOString() },
          { id: 'm2', body: 'body m2', fromOwner: true, system: false, createdAt: '2026-12-01T10:00:00.000Z', readAt: AT.toISOString() },
        ],
        hasMore: false,
      },
    })
    expect(db.message.updateMany).toHaveBeenCalledWith({
      where: { clientId: 'persona_l1', fromOwner: false, readAt: null },
      data: { readAt: AT },
    })
  })

  it('anyone who is not a client is not_found, and nothing is marked', async () => {
    db.user.findUnique.mockResolvedValue({ id: 'persona_owner', name: 'Yoyo', role: 'OWNER', status: 'ACTIVE' } as never)
    expect(await ownerThread('persona_owner')).toEqual({ ok: false, status: 404, error: 'not_found', message: expect.any(String) })

    db.user.findUnique.mockResolvedValue(null)
    expect(await ownerThread('nobody')).toMatchObject({ ok: false, status: 404, error: 'not_found' })
    expect(db.message.updateMany).not.toHaveBeenCalled()
  })

  it('a bad before is invalid_before and marks nothing read (issue #113)', async () => {
    db.user.findUnique.mockResolvedValue({ id: 'persona_l1', name: 'Kara Lee', role: 'CLIENT', status: 'ACTIVE' } as never)
    db.message.findFirst.mockResolvedValue(null)

    expect(await ownerThread('persona_l1', 'nope')).toEqual({
      ok: false,
      status: 400,
      error: 'invalid_before',
      message: expect.any(String),
    })
    expect(db.message.updateMany).not.toHaveBeenCalled()
  })

  it('a removed client’s thread still reads, with canReply false', async () => {
    db.user.findUnique.mockResolvedValue({ id: 'persona_x', name: 'Rae', role: 'CLIENT', status: 'REMOVED' } as never)
    const result = await ownerThread('persona_x')
    expect(result).toMatchObject({ ok: true, thread: { client: { canReply: false } } })
  })
})

describe('ownerReply', () => {
  it('stores Yoyo’s reply at clock.now() and sends message_from_owner with key message:<id>', async () => {
    db.user.findUnique.mockResolvedValue({ id: 'persona_l1', name: 'Kara Lee', role: 'CLIENT', status: 'ACTIVE' } as never)
    db.message.create.mockResolvedValue(row('msg_reply', { fromOwner: true, body: 'Of course!' }) as never)

    const result = await ownerReply('persona_l1', 'Of course!')

    expect(result).toEqual({
      ok: true,
      message: { id: 'msg_reply', body: 'Of course!', fromOwner: true, system: false, createdAt: '2026-12-01T10:00:00.000Z', readAt: null },
    })
    expect(db.message.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: { clientId: 'persona_l1', fromOwner: true, body: 'Of course!', createdAt: AT } })
    )
    expect(notify).toHaveBeenCalledWith('persona_l1', 'message_from_owner', {
      key: 'message:msg_reply',
      data: { text: 'Of course!' },
    })
  })

  it.each(['REMOVED', 'DELETED', 'PENDING'])('a %s client is 409 client_inactive and nothing is stored or sent', async (status) => {
    db.user.findUnique.mockResolvedValue({ id: 'persona_x', name: 'Rae', role: 'CLIENT', status } as never)

    expect(await ownerReply('persona_x', 'hello')).toEqual({
      ok: false,
      status: 409,
      error: 'client_inactive',
      message: expect.any(String),
    })
    expect(db.message.create).not.toHaveBeenCalled()
    expect(notify).not.toHaveBeenCalled()
  })

  it('not a client is 404 not_found', async () => {
    db.user.findUnique.mockResolvedValue(null)
    expect(await ownerReply('nobody', 'hello')).toMatchObject({ ok: false, status: 404, error: 'not_found' })
    expect(db.message.create).not.toHaveBeenCalled()
  })
})

describe('countUnreadThreads', () => {
  it('counts clients (not the demo account) with an unread message to Yoyo', async () => {
    db.user.count.mockResolvedValue(2)

    expect(await countUnreadThreads()).toBe(2)
    expect(db.user.count).toHaveBeenCalledWith({
      where: { role: 'CLIENT', isDemo: false, messages: { some: { fromOwner: false, readAt: null, system: false } } },
    })
  })
})
