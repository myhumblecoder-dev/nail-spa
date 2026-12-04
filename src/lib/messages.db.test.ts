/**
 * The message queries against the local Docker Postgres (`pnpm test:db`):
 * paging with `before` across tied timestamps, read marking per side, the
 * inbox's last message and filtered unread count, and the Today count.
 *
 * Shares the database with other work: it makes its own clients (no phone and
 * no device, so nothing is texted or pushed to them) and removes exactly what
 * it made. Yoyo's own alerts go to the fake push provider. Needs `pnpm db:seed`.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { config } from 'dotenv'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
config({ path: join(root, '.env.local'), quiet: true })
config({ path: join(root, '.env'), quiet: true })

const { prisma } = await import('@/lib/db')
const { assertLocalDatabase } = await import('@/lib/localDbGuard')
const { resetNow, setNow } = await import('@/lib/clock')
const { MESSAGE_PAGE, clientThread, countUnreadThreads, ownerReply, ownerThread, ownerThreads, postClientMessage } =
  await import('@/lib/messages')

const RUN = `dbtest-msg-${process.pid}-${Date.now()}`
const reader = `${RUN}-reader`
const pager = `${RUN}-pager`
const removed = `${RUN}-removed`
const demo = `${RUN}-demo`
const cursor = `${RUN}-cursor`
const clocked = `${RUN}-clocked`
const ids = [reader, pager, removed, demo, cursor, clocked]

beforeAll(async () => {
  assertLocalDatabase(process.env.DATABASE_URL)
  await prisma.user.createMany({
    data: [
      { id: reader, name: 'DB Msg Reader', role: 'CLIENT', status: 'ACTIVE' },
      { id: pager, name: 'DB Msg Pager', role: 'CLIENT', status: 'ACTIVE' },
      { id: removed, name: 'DB Msg Removed', role: 'CLIENT', status: 'REMOVED' },
      { id: demo, name: 'DB Msg Demo', role: 'CLIENT', status: 'ACTIVE', isDemo: true },
      { id: cursor, name: 'DB Msg Cursor', role: 'CLIENT', status: 'ACTIVE' },
      { id: clocked, name: 'DB Msg Clocked', role: 'CLIENT', status: 'ACTIVE' },
    ],
  })
})

afterAll(async () => {
  const messages = await prisma.message.findMany({ where: { clientId: { in: ids } }, select: { id: true } })
  await prisma.notice.deleteMany({ where: { key: { in: messages.map((m) => `message:${m.id}`) } } })
  await prisma.user.deleteMany({ where: { id: { in: ids } } })
  await prisma.$disconnect()
})

describe('messages (Postgres)', () => {
  it('pages 50 at a time with before=<id>, newest last, through tied timestamps', async () => {
    // Every message at the same instant, so only the id orders them.
    const at = new Date('2026-11-01T12:00:00Z')
    const total = MESSAGE_PAGE + 7
    await prisma.message.createMany({
      data: Array.from({ length: total }, (_, i) => ({
        id: `${RUN}-p${String(i).padStart(3, '0')}`,
        clientId: pager,
        fromOwner: i % 2 === 0,
        body: `m${i}`,
        createdAt: at,
      })),
    })

    const first = await clientThread(pager)
    if (!first.ok) throw new Error('expected a page')
    expect(first.page.messages).toHaveLength(MESSAGE_PAGE)
    expect(first.page.hasMore).toBe(true)
    expect(first.page.messages.at(-1)!.body).toBe(`m${total - 1}`)

    const second = await clientThread(pager, first.page.messages[0].id)
    if (!second.ok) throw new Error('expected a page')
    expect(second.page.messages.map((m) => m.body)).toEqual(Array.from({ length: 7 }, (_, i) => `m${i}`))
    expect(second.page.hasMore).toBe(false)
  })

  it("a before id from another client's thread is refused", async () => {
    const [other] = await prisma.message.findMany({ where: { clientId: pager }, take: 1, select: { id: true } })
    expect(await clientThread(reader, other.id)).toEqual({ ok: false, error: 'invalid_before' })
  })

  it('a bad before on either side is refused and leaves the thread unread (issue #113)', async () => {
    const toYoyo = await prisma.message.create({ data: { clientId: cursor, fromOwner: false, body: 'to Yoyo' } })
    const toClient = await prisma.message.create({ data: { clientId: cursor, fromOwner: true, body: 'to client' } })

    expect(await clientThread(cursor, 'no-such-message')).toEqual({ ok: false, error: 'invalid_before' })
    expect(await ownerThread(cursor, 'no-such-message')).toMatchObject({ ok: false, status: 400, error: 'invalid_before' })

    const after = await prisma.message.findMany({ where: { id: { in: [toYoyo.id, toClient.id] } }, select: { readAt: true } })
    expect(after).toEqual([{ readAt: null }, { readAt: null }])
  })

  it('createdAt comes from the dev clock, like readAt, so a message is never read before it was sent (issue #113)', async () => {
    // The dev clock only moves with dev tools on (clock.ts); the test turns them on for itself.
    const devAuth = process.env.DEV_AUTH
    process.env.DEV_AUTH = '1'
    try {
      const sentAt = new Date('2026-06-01T09:00:00Z')
      setNow(sentAt)
      const sent = await postClientMessage({ id: clocked, name: 'DB Msg Clocked' }, 'From the moved clock')
      const reply = await ownerReply(clocked, 'Reply on the moved clock')
      if (!sent || !reply.ok) throw new Error('expected both writes to store')
      expect(sent.createdAt).toBe(sentAt.toISOString())
      expect(reply.message.createdAt).toBe(sentAt.toISOString())

      const readAt = new Date('2026-06-01T09:05:00Z')
      setNow(readAt)
      await ownerThread(clocked)
      const stored = await prisma.message.findUniqueOrThrow({ where: { id: sent.id } })
      expect(stored.createdAt).toEqual(sentAt)
      expect(stored.readAt).toEqual(readAt)
    } finally {
      resetNow()
      if (devAuth === undefined) delete process.env.DEV_AUTH
      else process.env.DEV_AUTH = devAuth
    }
  })

  it('client writes → Yoyo sees it unread first; her GET marks it read; her reply is read on the client GET', async () => {
    const before = await countUnreadThreads()

    const sent = await postClientMessage({ id: reader, name: 'DB Msg Reader' }, 'Can I do almond shape?')
    if (!sent) throw new Error('the reader is not deleted, so the post must store')
    expect(await countUnreadThreads()).toBe(before + 1)

    const inbox = await ownerThreads()
    expect(inbox[0]).toMatchObject({ clientId: reader, unread: 1, lastMessage: 'Can I do almond shape?', canReply: true })

    const opened = await ownerThread(reader)
    expect(opened).toMatchObject({ ok: true, thread: { client: { id: reader, canReply: true } } })
    expect(await countUnreadThreads()).toBe(before)
    const stored = await prisma.message.findUniqueOrThrow({ where: { id: sent.id } })
    expect(stored.readAt).not.toBeNull()

    const reply = await ownerReply(reader, 'Of course!')
    if (!reply.ok) throw new Error('expected a reply')
    expect(reply.message.readAt).toBeNull()

    await clientThread(reader)
    const read = await prisma.message.findUniqueOrThrow({ where: { id: reply.message.id } })
    expect(read.readAt).not.toBeNull()
  })

  it("a removed client's thread is listed read-only and refuses a reply", async () => {
    await prisma.message.create({ data: { clientId: removed, fromOwner: false, body: 'bye' } })

    const row = (await ownerThreads()).find((t) => t.clientId === removed)
    expect(row).toMatchObject({ canReply: false, unread: 1 })
    expect(await ownerReply(removed, 'hello')).toMatchObject({ ok: false, status: 409, error: 'client_inactive' })
  })

  it("the demo account's thread stays out of the inbox and the Today count", async () => {
    const before = await countUnreadThreads()
    await prisma.message.create({ data: { clientId: demo, fromOwner: false, body: 'App Review says hi' } })

    expect((await ownerThreads()).some((t) => t.clientId === demo)).toBe(false)
    expect(await countUnreadThreads()).toBe(before)
  })
})
