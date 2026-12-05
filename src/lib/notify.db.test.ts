/**
 * The Notice ledger and the in-app record against the local Docker Postgres
 * (`pnpm test:db`): the unique indexes on `Notice.key` and `Message.noticeKey`,
 * not application code, are what make a notice go out once and leave one line,
 * so they have to be proven against a real database under real concurrency.
 * Needs the seed's settings (`pnpm db:seed`).
 *
 * The database is shared with other work, so every key here carries a
 * per-run prefix, the client is made for the run, and only those rows are
 * removed: opening a seeded persona's thread would mark her messages read.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { config } from 'dotenv'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
config({ path: join(root, '.env.local'), quiet: true })
config({ path: join(root, '.env'), quiet: true })

// Imported after dotenv so the client reads the local DATABASE_URL.
const { prisma } = await import('@/lib/db')
const { assertLocalDatabase } = await import('@/lib/localDbGuard')
const notices = await import('@/lib/notices')
const { notify } = await import('@/lib/notify')
const { clientThread, countUnreadThreads, ownerThread, ownerThreads, postClientMessage } = await import('@/lib/messages')
const outbox = await import('@/lib/outbox')

const RUN = `dbtest-${process.pid}-${Date.now()}`
const key = (name: string) => `${RUN}:${name}`
const RACERS = 12
const KARA = `${RUN}-client`
const DEVICE = `${RUN}-device`

const confirmed = { bookingId: 'bk_kara_tomorrow', date: '2026-12-04', startMinute: 600, serviceName: 'Gel manicure', priceCents: 4500 }
const lines = (k: string) => prisma.message.findMany({ where: { noticeKey: k } })

beforeAll(async () => {
  assertLocalDatabase(process.env.DATABASE_URL)
  await prisma.user.create({ data: { id: KARA, role: 'CLIENT', status: 'ACTIVE', name: 'DB Kara', depth: 1 } })
})
beforeEach(() => outbox.clear())
afterAll(async () => {
  await prisma.notice.deleteMany({ where: { key: { startsWith: RUN } } })
  // Cascades to the client's messages and device.
  await prisma.user.deleteMany({ where: { id: KARA } })
  await prisma.$disconnect()
})

describe('claim (Postgres)', () => {
  it(`exactly one of ${RACERS} concurrent claims wins a key`, async () => {
    const results = await Promise.all(Array.from({ length: RACERS }, () => notices.claim(key('race'), 'record')))

    expect(results.filter(Boolean)).toHaveLength(1)
    expect(await prisma.notice.count({ where: { key: key('race') } })).toBe(1)
  })

  it('a failed key is taken back by exactly one concurrent retry, and not after 3 attempts', async () => {
    const first = await notices.claim(key('retry'), 'push')
    await notices.markFailed(first!.id, 'boom')

    const retries = await Promise.all(Array.from({ length: RACERS }, () => notices.claim(key('retry'), 'push')))
    expect(retries.filter(Boolean)).toHaveLength(1)

    await notices.markFailed(first!.id, 'boom again')
    expect(await notices.claim(key('retry'), 'push')).not.toBeNull()
    await notices.markFailed(first!.id, 'third strike')

    const row = await prisma.notice.findUnique({ where: { key: key('retry') } })
    expect(row).toMatchObject({ status: 'failed', attempts: 3, lastError: 'third strike' })
    expect(await notices.claim(key('retry'), 'push')).toBeNull()
    expect((await notices.retryable()).map((n) => n.key)).not.toContain(key('retry'))
  })

  it('after a partial delivery the re-claim owes only the undelivered channel', async () => {
    const first = await notices.claim(key('partial'), 'record+push')
    await notices.markFailed(first!.id, 'push: boom', 'push')

    const retry = await notices.claim(key('partial'), 'record+push')
    expect(retry).toMatchObject({ status: 'claimed', channel: 'push', attempts: 1 })
  })

  it('a claimed (possibly sent) key is never taken back', async () => {
    await notices.claim(key('crashed'), 'push')
    expect(await notices.claim(key('crashed'), 'push')).toBeNull()
  })
})

describe('notify (Postgres + fake push): every notice is a push plus an in-app record (ADR 0110)', () => {
  it(`${RACERS} concurrent notify calls → one record line, Notice "sent"`, async () => {
    const k = key('booking-confirm:race')
    const results = await Promise.all(Array.from({ length: RACERS }, () => notify(KARA, 'booking_confirmed', { key: k, data: confirmed })))

    expect(results.filter((r) => r.status === 'sent')).toHaveLength(1)
    expect(results.filter((r) => r.status === 'skipped')).toHaveLength(RACERS - 1)
    const written = await lines(k)
    expect(written).toHaveLength(1)
    expect(written[0]).toMatchObject({
      clientId: KARA,
      fromOwner: true,
      system: true,
      readAt: null,
      body: "You're booked for Fri 4 Dec at 10:00am — Gel manicure, $45.",
    })

    const row = await prisma.notice.findUnique({ where: { key: k } })
    expect(row).toMatchObject({ status: 'sent', channel: 'record', attempts: 1, lastError: null })
    expect(row?.sentAt).toBeInstanceOf(Date)
  })

  it('with a device: one push and one line; no text goes anywhere', async () => {
    await prisma.deviceToken.create({ data: { token: DEVICE, userId: KARA, apnsEnv: 'sandbox' } })
    try {
      const k = key('booking-cancel:dev')
      const result = await notify(KARA, 'booking_cancelled_by_owner', { key: k, data: { bookingId: 'bk_x', date: '2026-12-04' } })

      expect(result).toEqual({ status: 'sent', channels: ['record', 'push'] })
      expect(await lines(k)).toHaveLength(1)
      expect(outbox.list({ to: DEVICE })).toEqual([
        expect.objectContaining({ kind: 'push', route: '/bookings/bk_x', body: 'Visit cancelled: Yoyo has had to cancel your visit on Fri 4 Dec. Tap to pick another day.' }),
      ])
      expect(new Set(outbox.list().map((e) => e.kind))).toEqual(new Set(['push']))
      expect(await prisma.notice.findUnique({ where: { key: k } })).toMatchObject({ status: 'sent', channel: 'record+push' })
    } finally {
      await prisma.deviceToken.deleteMany({ where: { token: DEVICE } })
    }
  })

  it('the unique noticeKey holds even when the ledger forgets: a resend writes no second line', async () => {
    const k = key('booking-change:forgot')
    const data = { bookingId: 'bk_x', date: '2026-12-05', startMinute: 660 }
    await notify(KARA, 'booking_changed', { key: k, data })
    // As a re-seed does for seeded bookings: the Notice row goes, the line stays.
    await prisma.notice.delete({ where: { key: k } })

    await expect(notify(KARA, 'booking_changed', { key: k, data })).resolves.toEqual({ status: 'sent', channels: ['record'] })
    expect(await lines(k)).toHaveLength(1)
  })

  it('both sides see the line, it says system: true, and it never counts as unread', async () => {
    const unreadBefore = await countUnreadThreads()
    const k = key('booking-paused:seen')
    await notify(KARA, 'booking_paused', { key: k, data: {} })
    const [line] = await lines(k)
    expect(await countUnreadThreads()).toBe(unreadBefore)

    const client = await clientThread(KARA)
    if (!client.ok) throw new Error('client thread refused')
    expect(client.page.messages.find((m) => m.id === line.id)).toEqual({
      id: line.id,
      body: 'We missed you today. Booking is paused for now — message Yoyo to sort it out.',
      fromOwner: true,
      system: true,
      createdAt: line.createdAt.toISOString(),
    })
    expect(JSON.stringify(client)).not.toContain(k)

    const owner = await ownerThread(KARA)
    if (!owner.ok) throw new Error('owner thread refused')
    expect(owner.thread.messages.find((m) => m.id === line.id)).toMatchObject({ system: true, fromOwner: true })
  })
})

describe("Yoyo's inbox with system lines (Postgres, ADR 0110)", () => {
  // Made for this test alone, so its thread holds nothing but what it adds.
  const LEE = `${RUN}-inbox`
  const row = async () => (await ownerThreads()).find((t) => t.clientId === LEE)

  beforeAll(async () => {
    await prisma.user.create({ data: { id: LEE, role: 'CLIENT', status: 'ACTIVE', name: 'DB Lee', depth: 1 } })
  })
  afterAll(async () => {
    await prisma.user.deleteMany({ where: { id: LEE } })
  })

  it('a thread with only system lines has a row (her only way in), previewing the latest line, nothing unread', async () => {
    await notify(LEE, 'request_approved', { key: key('inbox-approved'), data: {} })
    await notify(LEE, 'booking_paused', { key: key('inbox-paused'), data: {} })
    const paused = (await lines(key('inbox-paused')))[0]

    expect(await row()).toEqual({
      clientId: LEE,
      clientName: 'DB Lee',
      lastMessage: 'We missed you today. Booking is paused for now — message Yoyo to sort it out.',
      lastFromOwner: true,
      lastSystem: true,
      lastAt: paused.createdAt.toISOString(),
      unread: 0,
      canReply: true,
    })
  })

  it('once the client writes, the preview is her line even when a system line is newer, and only hers is unread', async () => {
    const mine = await postClientMessage({ id: LEE, name: 'DB Lee' }, 'Sorry, can we sort it?')
    await notify(LEE, 'booking_cancelled_by_owner', { key: key('inbox-later'), data: { bookingId: 'bk_y', date: '2026-12-04' } })

    expect(await row()).toMatchObject({ lastMessage: 'Sorry, can we sort it?', lastFromOwner: false, lastSystem: false, lastAt: mine!.createdAt, unread: 1 })
  })
})
