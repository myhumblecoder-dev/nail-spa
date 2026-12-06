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
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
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
const { notify, resendNotice } = await import('@/lib/notify')
const { sendEmailOnce, resendEmail } = await import('@/lib/email')
const { FAKE_PUSH_FAILING_TOKEN } = await import('@/lib/providers/fake/push')
const { staleReason } = await import('@/lib/noticeTruth')
const { holdState } = await import('@/lib/booking')
const { noticeKey } = notices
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
  // Contains, not startsWith: the resend tests key real events by this run's ids.
  await prisma.notice.deleteMany({ where: { key: { contains: RUN } } })
  // A booking restricts its client's deletion; the rest cascades (messages, devices).
  await prisma.booking.deleteMany({ where: { clientId: KARA } })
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
    await notices.markFailed(first!, 'boom')

    const retries = await Promise.all(Array.from({ length: RACERS }, () => notices.claim(key('retry'), 'push')))
    const won = retries.filter((r) => r !== null)
    expect(won).toHaveLength(1)

    await notices.markFailed(won[0]!, 'boom again')
    const third = await notices.claim(key('retry'), 'push')
    expect(third).not.toBeNull()
    await notices.markFailed(third!, 'third strike')

    const row = await prisma.notice.findUnique({ where: { key: key('retry') } })
    expect(row).toMatchObject({ status: 'failed', attempts: 3, lastError: 'third strike' })
    expect(await notices.claim(key('retry'), 'push')).toBeNull()
    expect((await notices.retryable()).map((n) => n.key)).not.toContain(key('retry'))
  })

  it('after a partial delivery the re-claim owes only the undelivered channel', async () => {
    const first = await notices.claim(key('partial'), 'record+push')
    await notices.markFailed(first!, 'push: boom', 'push')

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

describe("the tick's resend from the stored payload (Postgres, ADR 0117)", () => {
  const minutesFromNow = (m: number) => new Date(Date.now() + m * 60_000)
  const row = (k: string) => prisma.notice.findUniqueOrThrow({ where: { key: k } })
  const due = async (at: Date) => (await notices.dueForRetry(at)).map((n) => n.key)
  const setDevice = async (token: string | null) => {
    await prisma.deviceToken.deleteMany({ where: { userId: KARA } })
    if (token) await prisma.deviceToken.create({ data: { token, userId: KARA, apnsEnv: 'sandbox' } })
  }
  /** One of Yoyo's messages in Kara's thread, so a `message:<id>` notice is still true. */
  const yoyoSays = async (body: string) =>
    (await prisma.message.create({ data: { clientId: KARA, fromOwner: true, body } })).id
  // A far-off visit day unique to this run, so its day hold collides with nothing.
  const visitDay = `2027-${String((process.pid % 12) + 1).padStart(2, '0')}-${String((Date.now() % 28) + 1).padStart(2, '0')}`
  let bookings = 0
  const book = async (changeCount = 0) =>
    prisma.booking.create({
      data: {
        id: `${RUN}-bk${++bookings}`,
        clientId: KARA,
        serviceId: 'svc_gel',
        date: visitDay,
        startMinute: 600 + bookings * 60,
        serviceName: 'Gel manicure',
        durationMinutes: 60,
        priceCents: 4500,
        changeCount,
        // No day hold, as the demo account's visits: these rows must never collide with a real day.
        ...holdState('BOOKED', visitDay, { demo: true }),
      },
    })

  /** One step of retryNotices, for this row only (the tick's sweep is global). */
  async function sweep(k: string) {
    const taken = await notices.retake(await row(k))
    if (!taken) return null
    const payload = notices.readPayload(taken.payload)
    if (!payload) throw new Error('no payload')
    const stale = await staleReason(taken.key, new Date())
    if (stale) {
      await notices.markGivenUp(taken, stale, { loud: payload.kind === 'email' })
      return { status: 'stale' as const, reason: stale }
    }
    return payload.kind === 'notify' ? resendNotice(taken, payload) : resendEmail(taken, payload)
  }

  afterAll(async () => {
    await prisma.deviceToken.deleteMany({ where: { token: { in: [FAKE_PUSH_FAILING_TOKEN, DEVICE] } } })
  })

  it('a failed push is stored, due after the backoff, resent once to the device the client has now, and the payload dropped', async () => {
    await setDevice(FAKE_PUSH_FAILING_TOKEN)
    const k = noticeKey.message(await yoyoSays('See you soon'))

    const first = await notify(KARA, 'message_from_owner', { key: k, data: { text: 'See you soon' } })
    expect(first).toMatchObject({ status: 'failed' })
    const failed = await row(k)
    expect(failed).toMatchObject({ status: 'failed', channel: 'push', attempts: 1 })
    expect(failed.payload).toMatchObject({ kind: 'notify', to: KARA, push: { route: '/messages', collapseId: k } })
    const { address } = await prisma.settings.findFirstOrThrow()
    if (address) expect(JSON.stringify(failed.payload)).not.toContain(address)

    expect(await due(new Date())).not.toContain(k)
    expect(await due(minutesFromNow(6))).toContain(k)

    // The phone registers a working token in place of the failing one.
    await setDevice(DEVICE)
    expect(await sweep(k)).toEqual({ status: 'sent', channels: ['push'] })
    expect(outbox.list({ to: DEVICE })).toHaveLength(1)
    const sent = await row(k)
    expect(sent).toMatchObject({ status: 'sent', attempts: 2, lastError: null })
    expect(sent.payload).toBeNull()
    expect(await sweep(k)).toBeNull()
  })

  it('a push that keeps failing is given up after the limit, logged once, and never due again', async () => {
    await setDevice(FAKE_PUSH_FAILING_TOKEN)
    const k = noticeKey.message(await yoyoSays('Still there?'))
    const errors: string[] = []
    const spy = vi.spyOn(console, 'error').mockImplementation((line: unknown) => void errors.push(String(line)))
    try {
      await notify(KARA, 'message_from_owner', { key: k, data: { text: 'Still there?' } })
      expect(await sweep(k)).toMatchObject({ status: 'failed' })
      expect(errors.filter((l) => l.includes('gave up'))).toHaveLength(0)
      expect(await sweep(k)).toMatchObject({ status: 'failed' })

      const spent = await row(k)
      expect(spent).toMatchObject({ status: 'failed', attempts: notices.MAX_ATTEMPTS })
      expect(spent.payload).toBeNull()
      expect(errors.filter((l) => l.includes('gave up') && l.includes(k))).toHaveLength(1)
      expect(await due(minutesFromNow(60))).not.toContain(k)
      expect(await sweep(k)).toBeNull()
    } finally {
      spy.mockRestore()
    }
  })

  it(`a row stuck in claimed is due after the timeout, taken back by exactly one of ${RACERS} sweeps, and its line goes out once`, async () => {
    const booking = await book()
    const k = noticeKey.bookingConfirm(booking.id)
    const stored = {
      kind: 'notify' as const,
      to: KARA,
      event: 'booking_confirmed',
      push: { title: 't', body: 'b', route: `/bookings/${booking.id}`, collapseId: k },
      line: 'Stuck line',
    }
    await setDevice(null)
    await notices.claim(k, 'record', stored)
    expect(await due(minutesFromNow(5))).not.toContain(k)
    expect(await due(minutesFromNow(11))).toContain(k)
    const stuck = await row(k)

    const taken = await Promise.all(Array.from({ length: RACERS }, () => notices.retake(stuck)))
    const winners = taken.filter((n) => n !== null)
    expect(winners).toHaveLength(1)
    expect(winners[0]).toMatchObject({ status: 'claimed', attempts: 1, lastError: 'stuck: claimed past the timeout' })

    expect(await resendNotice(winners[0]!, stored)).toEqual({ status: 'sent', channels: ['record'] })
    expect((await lines(k)).map((l) => l.body)).toEqual(['Stuck line'])
    expect(await row(k)).toMatchObject({ status: 'sent', attempts: 2, payload: null })
    await prisma.booking.delete({ where: { id: booking.id } })
  })

  it('a report email that failed is resent under the same key and lands once', async () => {
    const k = noticeKey.reportEmail(`${RUN}-rep1`)
    vi.stubEnv('FAKE_EMAIL_FAIL', '1')
    try {
      const first = await sendEmailOnce(k, { to: 'dev@example.com', subject: 'Report r1', text: 'Report: r1' })
      expect(first).toMatchObject({ status: 'failed' })
    } finally {
      vi.unstubAllEnvs()
    }
    expect(await row(k)).toMatchObject({ status: 'failed', channel: 'email', attempts: 1, payload: { kind: 'email', subject: 'Report r1' } })

    expect(await sweep(k)).toEqual({ status: 'sent' })
    expect(outbox.list({ to: 'dev@example.com' }).filter((e) => e.key === k)).toHaveLength(1)
    expect(await row(k)).toMatchObject({ status: 'sent', attempts: 2, payload: null })
  })

  // Review of #177: the tick must never put a notice on the phone that is no longer true.
  it('a failed change #1 is not resent after change #2 was delivered: given up quietly, no push', async () => {
    const booking = await book(2)
    const k1 = noticeKey.bookingChange(booking.id, 1)
    const k2 = noticeKey.bookingChange(booking.id, 2)
    const data = { bookingId: booking.id, date: visitDay, startMinute: 660 }

    await setDevice(FAKE_PUSH_FAILING_TOKEN)
    expect(await notify(KARA, 'booking_changed', { key: k1, data })).toMatchObject({ status: 'failed', delivered: ['record'] })
    await setDevice(DEVICE)
    expect(await notify(KARA, 'booking_changed', { key: k2, data: { ...data, startMinute: 720 } })).toMatchObject({ status: 'sent' })
    const pushes = outbox.list({ to: DEVICE }).length

    expect(await due(minutesFromNow(6))).toContain(k1)
    expect(await sweep(k1)).toEqual({ status: 'stale', reason: 'stale: booking changed again since' })
    expect(outbox.list({ to: DEVICE })).toHaveLength(pushes)
    expect(await row(k1)).toMatchObject({ status: 'failed', attempts: notices.MAX_ATTEMPTS, payload: null })
    expect(await due(minutesFromNow(60))).not.toContain(k1)
    await prisma.booking.delete({ where: { id: booking.id } })
  })

  it('"You\'re booked" that failed is not resent after the booking was cancelled', async () => {
    const booking = await book()
    const k = noticeKey.bookingConfirm(booking.id)
    await setDevice(FAKE_PUSH_FAILING_TOKEN)
    await notify(KARA, 'booking_confirmed', {
      key: k,
      data: { bookingId: booking.id, date: visitDay, startMinute: booking.startMinute, serviceName: 'Gel manicure', priceCents: 4500 },
    })
    await prisma.booking.update({ where: { id: booking.id }, data: holdState('CANCELLED', visitDay, { demo: true }) })
    await setDevice(DEVICE)

    expect(await sweep(k)).toEqual({ status: 'stale', reason: 'stale: booking no longer booked' })
    expect(outbox.list({ to: DEVICE })).toHaveLength(0)
  })

  it('a failed reminder is never the tick’s to resend: no payload, never due, its job decides (here: the visit was cancelled)', async () => {
    const booking = await book()
    const k = noticeKey.reminder(booking.id, visitDay)
    await setDevice(FAKE_PUSH_FAILING_TOKEN)
    const result = await notify(KARA, 'reminder', {
      key: k,
      data: { bookingId: booking.id, startMinute: booking.startMinute, serviceName: 'Gel manicure' },
    })
    expect(result).toMatchObject({ status: 'failed' })
    await prisma.booking.update({ where: { id: booking.id }, data: holdState('CANCELLED', visitDay, { demo: true }) })
    await setDevice(DEVICE)

    expect((await row(k)).payload).toBeNull()
    expect(await due(minutesFromNow(6))).not.toContain(k)
    expect(await due(minutesFromNow(60))).not.toContain(k)
    expect(outbox.list({ to: DEVICE })).toHaveLength(0)
  })
})
