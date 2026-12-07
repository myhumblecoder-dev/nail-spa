import { describe, it, expect, vi, beforeEach } from 'vitest'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db'
import { now } from '@/lib/clock'
import { notify, notifyOwner } from '@/lib/notify'
import {
  createBooking,
  changeBooking,
  cancelBooking,
  cancelForRemoval,
  listBookings,
  ownerUpdateBooking,
} from './bookingService'

vi.mock('@/lib/db', () => ({
  prisma: {
    $transaction: vi.fn(),
    $queryRaw: vi.fn(),
    $executeRaw: vi.fn(),
    settings: { upsert: vi.fn() },
    user: { findUniqueOrThrow: vi.fn(), update: vi.fn() },
    service: { findUnique: vi.fn() },
    closedDay: { findUnique: vi.fn() },
    booking: { count: vi.fn(), findUnique: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn() },
  },
}))
vi.mock('@/lib/clock', () => ({ now: vi.fn() }))
vi.mock('@/lib/notify', () => ({ notify: vi.fn(), notifyOwner: vi.fn() }))

const db = vi.mocked(prisma, true)

// 09:00 on Tue 1 Dec in New York.
const TODAY = '2026-12-01'
const TOMORROW = '2026-12-02'
const PLUS3 = '2026-12-04'
const PLUS5 = '2026-12-06'

const settings = {
  timezone: 'America/New_York',
  ownerName: 'Yoyo',
  dayStartMinute: 540,
  dayEndMinute: 840,
  slotStepMinutes: 30,
  bookingWindowDays: 28,
  maxUpcoming: 1,
  noShowLimit: 2,
  address: '1 Secret Lane',
}
const kara = { id: 'persona_l1', name: 'Kara Lee', status: 'ACTIVE', bookingPaused: false, isDemo: false, noShowCount: 0, pauseClearedAt: null }
const gel = { id: 'svc_gel', name: 'Gel manicure', priceCents: 4500, durationMinutes: 60, active: true }
const fullset = { id: 'svc_fullset', name: 'Gel full set', priceCents: 7500, durationMinutes: 90, active: true }
const karaTomorrow = {
  id: 'bk_kara_tomorrow',
  clientId: 'persona_l1',
  serviceId: 'svc_gel',
  date: TOMORROW,
  startMinute: 600,
  serviceName: 'Gel manicure',
  durationMinutes: 60,
  priceCents: 4000, // the snapshot: the menu has since gone up to 4500
  status: 'BOOKED',
  paidAt: null,
  changeCount: 0,
}

const p2002 = (target: unknown = ['dayHold']) =>
  new Prisma.PrismaClientKnownRequestError('Unique constraint failed', { code: 'P2002', clientVersion: '6', meta: { target } })

let committed: boolean
let latestChangeCount = 1
let latestStatus = 'BOOKED'
let sentBeforeCommit: boolean

beforeEach(() => {
  vi.resetAllMocks()
  committed = false
  sentBeforeCommit = false
  vi.mocked(now).mockReturnValue(new Date('2026-12-01T14:00:00Z'))
  db.settings.upsert.mockResolvedValue(settings as never)
  db.$transaction.mockImplementation((async (fn: (tx: typeof prisma) => Promise<unknown>) => {
    const result = await fn(prisma)
    committed = true
    return result
  }) as never)
  db.$queryRaw.mockResolvedValue([] as never)
  db.$executeRaw.mockResolvedValue(1 as never)
  db.user.findUniqueOrThrow.mockResolvedValue(kara as never)
  db.service.findUnique.mockResolvedValue(gel as never)
  db.closedDay.findUnique.mockResolvedValue(null)
  db.booking.count.mockResolvedValue(0)
  latestChangeCount = 1
  latestStatus = 'BOOKED'
  // By dayHold: nobody holds the day. By id: the post-commit re-read sees the booking as it now is.
  db.booking.findUnique.mockImplementation((async (args: { where: { id?: string } }) =>
    args.where.id ? { status: latestStatus, changeCount: latestChangeCount } : null) as never)
  db.booking.create.mockImplementation((async ({ data }: { data: Record<string, unknown> }) => ({
    id: 'bk_new',
    paidAt: null,
    ...data,
  })) as never)
  db.booking.update.mockImplementation((async ({ data }: { data: Record<string, unknown> }) => ({
    ...karaTomorrow,
    ...data,
    changeCount: karaTomorrow.changeCount + 1,
  })) as never)
  const record = (async () => {
    if (!committed) sentBeforeCommit = true
    return { status: 'sent', channels: ['record'] }
  }) as never
  vi.mocked(notify).mockImplementation(record)
  vi.mocked(notifyOwner).mockImplementation(record)
})

const book = (over: Partial<{ serviceId: string; date: string; startMinute: number }> = {}) =>
  createBooking('persona_l1', { serviceId: 'svc_gel', date: PLUS3, startMinute: 630, ...over })

function lockQuery(): string {
  const [strings] = db.$queryRaw.mock.calls[0] as unknown as [TemplateStringsArray]
  return strings.join('?')
}

describe('createBooking', () => {
  it('books an open day with snapshots of name, duration and price, holding the day', async () => {
    const result = await book()

    expect(result).toEqual({
      ok: true,
      booking: expect.objectContaining({
        id: 'bk_new',
        date: PLUS3,
        startMinute: 630,
        serviceName: 'Gel manicure',
        durationMinutes: 60,
        priceCents: 4500,
        status: 'BOOKED',
        canChange: true,
      }),
    })
    expect(db.booking.create).toHaveBeenCalledWith({
      data: {
        clientId: 'persona_l1',
        serviceId: 'svc_gel',
        date: PLUS3,
        startMinute: 630,
        serviceName: 'Gel manicure',
        durationMinutes: 60,
        priceCents: 4500,
        status: 'BOOKED',
        dayHold: PLUS3,
      },
      select: expect.objectContaining({ id: true }),
    })
  })

  it("locks the client's row before reading anything the rules depend on", async () => {
    await book()
    // NO KEY UPDATE: serialises this client's writes without blocking the
    // foreign-key share locks every Booking/Notice insert for them takes.
    expect(lockQuery()).toMatch(/SELECT .* FROM "User" WHERE "id" = \? FOR NO KEY UPDATE/)
    expect(db.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(db.booking.count.mock.invocationCallOrder[0])
    expect(db.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(db.user.findUniqueOrThrow.mock.invocationCallOrder[0])
  })

  it('locks the day being booked after the client, before reading whether it is closed or held', async () => {
    await book()
    const [strings, ...values] = db.$executeRaw.mock.calls[0] as unknown as [TemplateStringsArray, ...unknown[]]
    expect(strings.join('?')).toMatch(/pg_advisory_xact_lock/)
    expect(values).toContain(`day:${PLUS3}`)
    expect(db.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(db.$executeRaw.mock.invocationCallOrder[0])
    expect(db.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(db.closedDay.findUnique.mock.invocationCallOrder[0])
  })

  it('counts upcoming visits as BOOKED from today on', async () => {
    await book()
    expect(db.booking.count).toHaveBeenCalledWith({
      where: { clientId: 'persona_l1', status: 'BOOKED', date: { gte: TODAY } },
    })
  })

  it('sends the confirmation notice and the owner push after the commit, each with its key', async () => {
    await book()

    expect(notify).toHaveBeenCalledWith('persona_l1', 'booking_confirmed', {
      key: 'booking-confirm:bk_new',
      data: { bookingId: 'bk_new', date: PLUS3, startMinute: 630, serviceName: 'Gel manicure', priceCents: 4500 },
    })
    expect(notifyOwner).toHaveBeenCalledWith('owner_new_booking', {
      key: 'owner-new-booking:bk_new',
      data: { clientId: 'persona_l1', clientName: 'Kara Lee', date: PLUS3, startMinute: 630, serviceName: 'Gel manicure' },
    })
    expect(sentBeforeCommit).toBe(false)
  })

  it('re-reads the booking after the commit and sends nothing once it is no longer BOOKED, so "you\'re booked" never follows a removal (ADR 0088)', async () => {
    latestStatus = 'CANCELLED'
    const result = await book()
    expect(result.ok).toBe(true)
    expect(db.booking.findUnique).toHaveBeenCalledWith({ where: { id: 'bk_new' }, select: { status: true } })
    expect(notify).not.toHaveBeenCalled()
    expect(notifyOwner).not.toHaveBeenCalled()
  })

  it('still answers booked when a send throws: the booking is already committed', async () => {
    vi.mocked(notify).mockRejectedValue(new Error('copy bug'))
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect((await book()).ok).toBe(true)
    expect(spy).toHaveBeenCalled()
    spy.mockRestore()
  })

  it('a demo booking never holds a day', async () => {
    db.user.findUniqueOrThrow.mockResolvedValue({ ...kara, id: 'persona_demo', isDemo: true } as never)
    await createBooking('persona_demo', { serviceId: 'svc_gel', date: PLUS3, startMinute: 630 })
    expect(db.booking.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ dayHold: null }) }))
  })

  // S13.1 (#53), ADR 0023: "Given the persona_demo user books tomorrow, then
  // dayHold is null … and Yoyo gets no push." The owner alert is asked for
  // with the demo client's id, which is what notify() skips on (notify.test.ts
  // › "skips owner alerts about the demo account"); bookingService.db.test.ts
  // runs the whole scenario against Postgres.
  it('persona_demo booking tomorrow holds no day, and its owner alert names the demo client so notify skips it', async () => {
    db.user.findUniqueOrThrow.mockResolvedValue({ ...kara, id: 'persona_demo', name: 'App Review', isDemo: true } as never)
    const result = await createBooking('persona_demo', { serviceId: 'svc_gel', date: TOMORROW, startMinute: 630 })

    expect(result).toMatchObject({ ok: true, booking: { date: TOMORROW } })
    expect(db.booking.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ date: TOMORROW, status: 'BOOKED', dayHold: null }) })
    )
    expect(notifyOwner).toHaveBeenCalledTimes(1)
    expect(notifyOwner).toHaveBeenCalledWith('owner_new_booking', expect.objectContaining({ data: expect.objectContaining({ clientId: 'persona_demo' }) }))
  })

  it('maps a lost race on dayHold (P2002) to 409 day_taken, and sends nothing', async () => {
    db.$transaction.mockRejectedValue(p2002())
    expect(await book()).toEqual({
      ok: false,
      status: 409,
      error: 'day_taken',
      message: 'Someone just booked that day. Pick another?',
    })
    expect(notify).not.toHaveBeenCalled()
    expect(notifyOwner).not.toHaveBeenCalled()
  })

  it('recognises the dayHold index by its constraint name too', async () => {
    db.$transaction.mockRejectedValue(p2002('Booking_dayHold_key'))
    expect(await book()).toMatchObject({ status: 409, error: 'day_taken' })
  })

  it('rethrows any other unique violation', async () => {
    db.$transaction.mockRejectedValue(p2002(['id']))
    await expect(book()).rejects.toThrow('Unique constraint failed')
  })

  describe('refusals carry the ux §6.3 message and the documented status', () => {
    it('paused: 403 booking_paused', async () => {
      db.user.findUniqueOrThrow.mockResolvedValue({ ...kara, bookingPaused: true } as never)
      expect(await book()).toEqual({
        ok: false,
        status: 403,
        error: 'booking_paused',
        message: "Booking is paused on your account. Message Yoyo and she'll sort it out.",
      })
    })

    it('has an upcoming visit: 409 max_upcoming', async () => {
      db.booking.count.mockResolvedValue(1)
      expect(await book()).toEqual({
        ok: false,
        status: 409,
        error: 'max_upcoming',
        message: 'You can have one visit booked at a time. Change your current one instead?',
      })
    })

    it('max_upcoming says how many when more than one is allowed', async () => {
      db.settings.upsert.mockResolvedValue({ ...settings, maxUpcoming: 2 } as never)
      db.booking.count.mockResolvedValue(2)
      expect(await book()).toEqual({
        ok: false,
        status: 409,
        error: 'max_upcoming',
        message: 'You can have 2 visits booked at a time. Change one of them instead?',
      })
    })

    it('closed day: 409 day_closed, checked before taken', async () => {
      db.closedDay.findUnique.mockResolvedValue({ date: PLUS3, note: 'Away' } as never)
      db.booking.findUnique.mockResolvedValue({ id: 'someone' } as never)
      expect(await book()).toEqual({ ok: false, status: 409, error: 'day_closed', message: "Yoyo's closed that day." })
    })

    it('held day: 409 day_taken', async () => {
      db.booking.findUnique.mockResolvedValue({ id: 'someone' } as never)
      expect(await book()).toEqual({ ok: false, status: 409, error: 'day_taken', message: "That day's taken." })
      expect(db.booking.findUnique).toHaveBeenCalledWith({ where: { dayHold: PLUS3 }, select: { id: true } })
    })

    it('too long for the start: 400 too_long_for_start', async () => {
      db.service.findUnique.mockResolvedValue(fullset as never)
      expect(await book({ serviceId: 'svc_fullset', startMinute: 780 })).toEqual({
        ok: false,
        status: 400,
        error: 'too_long_for_start',
        message: 'Too long for a 1:00pm start — try an earlier time.',
      })
    })

    it('today, beyond the window, or off the grid: 400 outside_window', async () => {
      for (const over of [{ date: TODAY }, { date: '2026-12-30' }, { startMinute: 615 }, { startMinute: 480 }]) {
        expect(await book(over)).toMatchObject({ ok: false, status: 400, error: 'outside_window' })
      }
    })

    it('not active: 403 forbidden', async () => {
      db.user.findUniqueOrThrow.mockResolvedValue({ ...kara, status: 'REMOVED' } as never)
      expect(await book()).toMatchObject({ ok: false, status: 403, error: 'forbidden' })
    })

    it('an unknown or retired service: 400 service_unavailable', async () => {
      db.service.findUnique.mockResolvedValue({ ...gel, active: false } as never)
      expect(await book()).toMatchObject({ ok: false, status: 400, error: 'service_unavailable' })
      db.service.findUnique.mockResolvedValue(null)
      expect(await book()).toMatchObject({ ok: false, status: 400, error: 'service_unavailable' })
    })

    it('a refusal writes and sends nothing', async () => {
      db.booking.count.mockResolvedValue(1)
      await book()
      expect(db.booking.create).not.toHaveBeenCalled()
      expect(notify).not.toHaveBeenCalled()
    })
  })
})

describe('changeBooking', () => {
  beforeEach(() => {
    db.booking.findFirst.mockResolvedValue(karaTomorrow as never)
    db.booking.count.mockResolvedValue(1) // Kara's one upcoming visit is the one being moved
    latestChangeCount = 1
    latestStatus = 'BOOKED'
    // findUnique answers both the day-hold read (null: free) and the re-read of changeCount after the commit.
    db.booking.findUnique.mockImplementation((async (args: { select?: { changeCount?: boolean } }) =>
      args.select?.changeCount ? { changeCount: latestChangeCount, status: latestStatus } : null) as never)
  })

  it('moving is never refused for having a visit: tomorrow → +5 with maxUpcoming 1', async () => {
    const result = await changeBooking('persona_l1', 'bk_kara_tomorrow', { date: PLUS5 })
    expect(result).toMatchObject({ ok: true, booking: { date: PLUS5, startMinute: 600 } })
    expect(db.booking.update).toHaveBeenCalledWith({
      where: { id: 'bk_kara_tomorrow' },
      data: { date: PLUS5, startMinute: 600, status: 'BOOKED', dayHold: PLUS5, changeCount: { increment: 1 } },
      select: expect.objectContaining({ id: true, changeCount: true }),
    })
  })

  it('looks the booking up scoped to the caller, after the lock', async () => {
    await changeBooking('persona_l1', 'bk_kara_tomorrow', { date: PLUS5 })
    expect(db.booking.findFirst).toHaveBeenCalledWith({ where: { id: 'bk_kara_tomorrow', clientId: 'persona_l1' } })
    expect(db.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(db.booking.findFirst.mock.invocationCallOrder[0])
  })

  it("someone else's booking looks like no booking: 404", async () => {
    db.booking.findFirst.mockResolvedValue(null)
    expect(await changeBooking('persona_l2', 'bk_kara_tomorrow', { date: PLUS5 })).toEqual({
      ok: false,
      status: 404,
      error: 'not_found',
      message: "We couldn't find that visit.",
    })
  })

  it("keeps its own day: a time change on the same date isn't taken by itself", async () => {
    db.booking.findUnique.mockResolvedValue({ id: 'bk_kara_tomorrow' } as never)
    const result = await changeBooking('persona_l1', 'bk_kara_tomorrow', { startMinute: 660 })
    expect(result).toMatchObject({ ok: true, booking: { date: TOMORROW, startMinute: 660 } })
  })

  it("a day held by someone else: 409 day_taken, and the original day isn't touched", async () => {
    db.booking.findUnique.mockResolvedValue({ id: 'someone' } as never)
    expect(await changeBooking('persona_l1', 'bk_kara_tomorrow', { date: PLUS5 })).toMatchObject({
      status: 409,
      error: 'day_taken',
    })
    expect(db.booking.update).not.toHaveBeenCalled()
  })

  it('a lost race on the new day: 409 day_taken (the transaction rolls back, so the old day stays held)', async () => {
    db.$transaction.mockRejectedValue(p2002())
    expect(await changeBooking('persona_l1', 'bk_kara_tomorrow', { date: PLUS5 })).toMatchObject({
      status: 409,
      error: 'day_taken',
    })
    expect(notify).not.toHaveBeenCalled()
  })

  it('keeps the price snapshot when the service is unchanged (ADR 0046)', async () => {
    await changeBooking('persona_l1', 'bk_kara_tomorrow', { serviceId: 'svc_gel', date: PLUS5 })
    const { data } = db.booking.update.mock.calls[0][0] as { data: Record<string, unknown> }
    expect(data).not.toHaveProperty('priceCents')
    expect(db.service.findUnique).not.toHaveBeenCalled()
  })

  it('takes a fresh snapshot for a new service, fitted against its duration', async () => {
    db.service.findUnique.mockResolvedValue(fullset as never)
    await changeBooking('persona_l1', 'bk_kara_tomorrow', { serviceId: 'svc_fullset' })
    expect(db.booking.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ serviceId: 'svc_fullset', serviceName: 'Gel full set', durationMinutes: 90, priceCents: 7500 }),
      }),
    )

    vi.mocked(db.booking.update).mockClear()
    expect(await changeBooking('persona_l1', 'bk_kara_tomorrow', { serviceId: 'svc_fullset', startMinute: 780 })).toMatchObject({
      error: 'too_long_for_start',
    })
    expect(db.booking.update).not.toHaveBeenCalled()
  })

  it('on the day itself: 409 same_day_change, message Yoyo', async () => {
    db.booking.findFirst.mockResolvedValue({ ...karaTomorrow, date: TODAY } as never)
    expect(await changeBooking('persona_l1', 'bk_kara_tomorrow', { date: PLUS5 })).toEqual({
      ok: false,
      status: 409,
      error: 'same_day_change',
      message: 'Your visit is today, so please message Yoyo to change it.',
    })
  })

  it('a cancelled or past visit: 409 not_changeable', async () => {
    for (const over of [{ status: 'CANCELLED' }, { date: '2026-11-20' }]) {
      db.booking.findFirst.mockResolvedValue({ ...karaTomorrow, ...over } as never)
      expect(await changeBooking('persona_l1', 'bk_kara_tomorrow', { date: PLUS5 })).toMatchObject({
        status: 409,
        error: 'not_changeable',
      })
    }
  })

  it('a paused client cannot move a visit either: 403 booking_paused', async () => {
    db.user.findUniqueOrThrow.mockResolvedValue({ ...kara, bookingPaused: true } as never)
    expect(await changeBooking('persona_l1', 'bk_kara_tomorrow', { date: PLUS5 })).toMatchObject({ error: 'booking_paused' })
  })

  it('sends one "changed" notice and one owner push, keyed by the change count, after the commit', async () => {
    await changeBooking('persona_l1', 'bk_kara_tomorrow', { date: PLUS5, startMinute: 630 })
    expect(notify).toHaveBeenCalledWith('persona_l1', 'booking_changed', {
      key: 'booking-change:bk_kara_tomorrow:1',
      // The push routes to the booking (architecture §9).
      data: { bookingId: 'bk_kara_tomorrow', date: PLUS5, startMinute: 630 },
    })
    expect(notifyOwner).toHaveBeenCalledWith('owner_booking_moved', {
      key: 'owner-booking-moved:bk_kara_tomorrow:1',
      data: { clientId: 'persona_l1', clientName: 'Kara Lee', date: PLUS5, startMinute: 630 },
    })
    expect(sentBeforeCommit).toBe(false)
  })

  it("skips a change's notices when a later change has already committed, so texts never arrive out of order", async () => {
    // Two quick changes from the same client: this one committed as change 1, but
    // change 2 committed before its sends ran. Change 2 sends its own notices.
    latestChangeCount = 2
    const result = await changeBooking('persona_l1', 'bk_kara_tomorrow', { date: PLUS5 })
    expect(result).toMatchObject({ ok: true })
    expect(db.booking.findUnique).toHaveBeenCalledWith({
      where: { id: 'bk_kara_tomorrow' },
      select: { changeCount: true, status: true },
    })
    expect(notify).not.toHaveBeenCalled()
    expect(notifyOwner).not.toHaveBeenCalled()
  })

  it('skips a change\'s notices when the visit was cancelled before they went out, so "moved" never follows "cancelled"', async () => {
    latestStatus = 'CANCELLED'
    expect(await changeBooking('persona_l1', 'bk_kara_tomorrow', { date: PLUS5 })).toMatchObject({ ok: true })
    expect(notify).not.toHaveBeenCalled()
    expect(notifyOwner).not.toHaveBeenCalled()
  })

  it('a change to exactly what it already is writes and sends nothing', async () => {
    const result = await changeBooking('persona_l1', 'bk_kara_tomorrow', { date: TOMORROW, startMinute: 600, serviceId: 'svc_gel' })
    expect(result).toMatchObject({ ok: true, booking: { id: 'bk_kara_tomorrow', date: TOMORROW } })
    expect(db.booking.update).not.toHaveBeenCalled()
    expect(notify).not.toHaveBeenCalled()
  })
})

describe('cancelBooking', () => {
  beforeEach(() => {
    db.booking.findFirst.mockResolvedValue(karaTomorrow as never)
  })

  it('cancels by CLIENT and releases the day', async () => {
    const result = await cancelBooking('persona_l1', 'bk_kara_tomorrow')
    expect(result).toMatchObject({ ok: true, booking: { id: 'bk_kara_tomorrow', status: 'CANCELLED', canChange: false } })
    expect(db.booking.update).toHaveBeenCalledWith({
      where: { id: 'bk_kara_tomorrow' },
      data: { status: 'CANCELLED', dayHold: null, cancelledBy: 'CLIENT', cancelledAt: new Date('2026-12-01T14:00:00Z') },
      select: expect.objectContaining({ id: true }),
    })
  })

  it('notifies the client and pushes Yoyo "Cancelled", after the commit', async () => {
    await cancelBooking('persona_l1', 'bk_kara_tomorrow')
    expect(notify).toHaveBeenCalledWith('persona_l1', 'booking_cancelled_by_client', {
      key: 'booking-cancel:bk_kara_tomorrow',
      data: { bookingId: 'bk_kara_tomorrow', date: TOMORROW },
    })
    expect(notifyOwner).toHaveBeenCalledWith('owner_booking_cancelled', {
      key: 'owner-booking-cancelled:bk_kara_tomorrow',
      data: { clientId: 'persona_l1', clientName: 'Kara Lee', date: TOMORROW },
    })
    expect(sentBeforeCommit).toBe(false)
  })

  it('is allowed while paused: cancelling only frees a day', async () => {
    db.user.findUniqueOrThrow.mockResolvedValue({ ...kara, bookingPaused: true } as never)
    expect((await cancelBooking('persona_l1', 'bk_kara_tomorrow')).ok).toBe(true)
  })

  it('404 for a booking that is not mine; 409 same_day_change on the day', async () => {
    db.booking.findFirst.mockResolvedValue(null)
    expect(await cancelBooking('persona_l2', 'bk_kara_tomorrow')).toMatchObject({ status: 404, error: 'not_found' })

    db.booking.findFirst.mockResolvedValue({ ...karaTomorrow, date: TODAY } as never)
    expect(await cancelBooking('persona_l1', 'bk_kara_tomorrow')).toMatchObject({ status: 409, error: 'same_day_change' })
    expect(db.booking.update).not.toHaveBeenCalled()
  })
})

describe('listBookings', () => {
  it("splits the caller's bookings into upcoming (soonest first) and past (latest first)", async () => {
    db.booking.findMany.mockResolvedValue([
      { ...karaTomorrow, id: 'old', date: '2026-11-01', status: 'COMPLETED' },
      { ...karaTomorrow, id: 'today', date: TODAY },
      { ...karaTomorrow, id: 'cancelled', date: PLUS3, status: 'CANCELLED' },
      karaTomorrow,
      { ...karaTomorrow, id: 'older', date: '2026-10-01', status: 'COMPLETED' },
    ] as never)

    const { upcoming, past } = await listBookings({ id: 'persona_l1', isDemo: false })
    expect(db.booking.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { clientId: 'persona_l1' }, select: expect.objectContaining({ id: true }) }),
    )
    expect(upcoming.map((b) => b.id)).toEqual(['today', 'bk_kara_tomorrow'])
    expect(past.map((b) => b.id)).toEqual(['cancelled', 'old', 'older'])
    expect(JSON.stringify({ upcoming, past })).not.toContain('Secret Lane')
  })

  it('canShowAddress follows the window for a client, and any upcoming visit for the demo account (ADR 0110)', async () => {
    // Now is 09:00 on 1 Dec in New York; PLUS3 is outside any real window.
    db.booking.findMany.mockResolvedValue([{ ...karaTomorrow, id: 'later', date: PLUS3 }] as never)
    const client = await listBookings({ id: 'persona_l1', isDemo: false })
    expect(client.upcoming[0].canShowAddress).toBe(false)
    const demo = await listBookings({ id: 'persona_demo', isDemo: true })
    expect(demo.upcoming[0].canShowAddress).toBe(true)
    expect(db.booking.findMany).toHaveBeenLastCalledWith(expect.objectContaining({ where: { clientId: 'persona_demo' } }))
  })
})

describe('ownerUpdateBooking', () => {
  const mia = { id: 'persona_l2', name: 'Mia Chen', status: 'ACTIVE', bookingPaused: false, isDemo: false, noShowCount: 1, pauseClearedAt: null }
  const miaToday = {
    id: 'bk_mia_today',
    clientId: 'persona_l2',
    client: { name: 'Mia Chen' },
    date: TODAY,
    startMinute: 600,
    serviceName: 'Gel manicure',
    durationMinutes: 60,
    priceCents: 4500,
    status: 'BOOKED',
    paidAt: null,
  }
  // 11:00 in New York: Mia's 10:00 visit has started.
  const NOW = new Date('2026-12-01T16:00:00Z')

  beforeEach(() => {
    vi.mocked(now).mockReturnValue(NOW)
    db.booking.findUnique.mockResolvedValue({ clientId: 'persona_l2' } as never)
    db.booking.findFirst.mockResolvedValue(miaToday as never)
    db.user.findUniqueOrThrow.mockResolvedValue(mia as never)
    db.booking.update.mockImplementation((async ({ data }: { data: Record<string, unknown> }) => ({ ...miaToday, ...data })) as never)
    db.user.update.mockResolvedValue({} as never)
  })

  const act = (action: 'cancel' | 'complete' | 'no_show' | 'paid' | 'unpaid', id = 'bk_mia_today') => ownerUpdateBooking(id, action)

  it('a missing booking is 404 not_found and opens no transaction', async () => {
    db.booking.findUnique.mockResolvedValue(null)
    expect(await act('complete', 'nope')).toEqual({ ok: false, status: 404, error: 'not_found', message: "We couldn't find that visit." })
    expect(db.$transaction).not.toHaveBeenCalled()
  })

  it("locks the client's row first, so a no-show and that client's own booking can't interleave", async () => {
    await act('complete')
    expect(lockQuery()).toMatch(/FOR NO KEY UPDATE/)
    expect(db.$queryRaw.mock.calls[0]).toContain('persona_l2')
    expect(db.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(db.booking.findFirst.mock.invocationCallOrder[0])
    expect(db.booking.findFirst).toHaveBeenCalledWith({
      where: { id: 'bk_mia_today', clientId: 'persona_l2' },
      select: expect.objectContaining({ id: true, clientId: true, paidAt: true }),
    })
  })

  it('complete: COMPLETED keeps the day held, sends nothing, and answers the owner DTO', async () => {
    const result = await act('complete')
    expect(db.booking.update).toHaveBeenCalledWith({
      where: { id: 'bk_mia_today' },
      data: { status: 'COMPLETED', dayHold: TODAY },
      select: expect.objectContaining({ id: true }),
    })
    expect(result).toEqual({
      ok: true,
      booking: {
        id: 'bk_mia_today',
        clientId: 'persona_l2',
        clientName: 'Mia Chen',
        date: TODAY,
        startMinute: 600,
        serviceName: 'Gel manicure',
        durationMinutes: 60,
        priceCents: 4500,
        status: 'COMPLETED',
        paidAt: null,
      },
    })
    expect(notify).not.toHaveBeenCalled()
    expect(notifyOwner).not.toHaveBeenCalled()
  })

  it('second no-show: NO_SHOW frees the day, Mia is paused at the limit and gets the "we missed you" text after the commit', async () => {
    const result = await act('no_show')
    expect(db.booking.update).toHaveBeenCalledWith({
      where: { id: 'bk_mia_today' },
      // noShowAt: when it was marked, so a later clear-pause can tell it apart (ADR 0088).
      data: { status: 'NO_SHOW', dayHold: null, noShowAt: NOW },
      select: expect.objectContaining({ id: true }),
    })
    expect(db.user.update).toHaveBeenCalledWith({
      where: { id: 'persona_l2' },
      data: { noShowCount: 2, bookingPaused: true },
    })
    expect(notify).toHaveBeenCalledWith('persona_l2', 'booking_paused', { key: 'booking-paused:bk_mia_today', data: {} })
    expect(sentBeforeCommit).toBe(false)
    expect(result).toMatchObject({ ok: true, booking: { status: 'NO_SHOW' } })
  })

  it('a first no-show counts but does not pause, and sends nothing', async () => {
    db.user.findUniqueOrThrow.mockResolvedValue({ ...mia, noShowCount: 0 } as never)
    await act('no_show')
    expect(db.user.update).toHaveBeenCalledWith({ where: { id: 'persona_l2' }, data: { noShowCount: 1, bookingPaused: false } })
    expect(notify).not.toHaveBeenCalled()
  })

  it('a no-show for a client already paused counts but does not text again', async () => {
    db.user.findUniqueOrThrow.mockResolvedValue({ ...mia, noShowCount: 2, bookingPaused: true } as never)
    await act('no_show')
    expect(db.user.update).toHaveBeenCalledWith({ where: { id: 'persona_l2' }, data: { noShowCount: 3, bookingPaused: true } })
    expect(notify).not.toHaveBeenCalled()
  })

  it('cancel: CANCELLED by OWNER, the day freed, and the client gets "Yoyo has had to cancel" after the commit', async () => {
    vi.mocked(now).mockReturnValue(NOW)
    await act('cancel')
    expect(db.booking.update).toHaveBeenCalledWith({
      where: { id: 'bk_mia_today' },
      data: { status: 'CANCELLED', dayHold: null, cancelledBy: 'OWNER', cancelledAt: NOW },
      select: expect.objectContaining({ id: true }),
    })
    expect(notify).toHaveBeenCalledWith('persona_l2', 'booking_cancelled_by_owner', {
      key: 'booking-cancel:bk_mia_today',
      data: { bookingId: 'bk_mia_today', date: TODAY },
    })
    // Yoyo did it herself: no push to her about it.
    expect(notifyOwner).not.toHaveBeenCalled()
    expect(sentBeforeCommit).toBe(false)
  })

  it('a demo booking cancelled by the owner still never holds a day', async () => {
    db.user.findUniqueOrThrow.mockResolvedValue({ ...mia, isDemo: true } as never)
    await act('complete')
    expect(db.booking.update).toHaveBeenCalledWith(expect.objectContaining({ data: { status: 'COMPLETED', dayHold: null } }))
  })

  it('paid sets paidAt to now; unpaid clears it; neither touches status or sends', async () => {
    vi.mocked(now).mockReturnValue(NOW)
    const paid = await act('paid')
    expect(db.booking.update).toHaveBeenLastCalledWith({ where: { id: 'bk_mia_today' }, data: { paidAt: NOW }, select: expect.anything() })
    expect(paid).toMatchObject({ ok: true, booking: { paidAt: NOW.toISOString() } })

    db.booking.findFirst.mockResolvedValue({ ...miaToday, paidAt: NOW } as never)
    await act('unpaid')
    expect(db.booking.update).toHaveBeenLastCalledWith({ where: { id: 'bk_mia_today' }, data: { paidAt: null }, select: expect.anything() })
    expect(notify).not.toHaveBeenCalled()
  })

  it('complete and no_show wait for the start time: a visit at 11:30 is 409 at 11:00 (owner ruling)', async () => {
    db.booking.findFirst.mockResolvedValue({ ...miaToday, startMinute: 690 } as never)
    expect(await act('complete')).toMatchObject({ status: 409, error: 'bad_transition' })
    expect(await act('no_show')).toMatchObject({ status: 409, error: 'bad_transition' })
    expect(db.booking.update).not.toHaveBeenCalled()
  })

  it('paid is refused for a visit whose day has not come: no prepayment (owner ruling)', async () => {
    db.booking.findFirst.mockResolvedValue({ ...miaToday, date: TOMORROW } as never)
    expect(await act('paid')).toMatchObject({ status: 409, error: 'bad_transition', message: "That visit can't be marked paid." })
    expect(db.booking.update).not.toHaveBeenCalled()
  })

  it('an illegal transition is 409 bad_transition and writes nothing', async () => {
    db.booking.findFirst.mockResolvedValue({ ...miaToday, status: 'CANCELLED' } as never)
    const result = await act('complete')
    expect(result).toEqual({ ok: false, status: 409, error: 'bad_transition', message: "That visit can't be marked done now." })
    for (const [action, visit, message] of [
      ['cancel', { status: 'BOOKED', date: '2026-11-30' }, "That visit can't be cancelled now."],
      ['no_show', { status: 'BOOKED', date: TOMORROW }, "That visit can't be marked a no-show now."],
      ['paid', { status: 'NO_SHOW' }, "That visit can't be marked paid."],
    ] as const) {
      db.booking.findFirst.mockResolvedValue({ ...miaToday, ...visit } as never)
      expect(await act(action)).toMatchObject({ error: 'bad_transition', message })
    }
    expect(db.booking.update).not.toHaveBeenCalled()
    expect(db.user.update).not.toHaveBeenCalled()
  })

  describe('undoing a mistaken no-show (complete on a NO_SHOW)', () => {
    beforeEach(() => {
      db.booking.findFirst.mockResolvedValue({ ...miaToday, date: '2026-11-24', status: 'NO_SHOW' } as never)
      db.user.findUniqueOrThrow.mockResolvedValue({ ...mia, noShowCount: 2, bookingPaused: true } as never)
    })

    it('marks it COMPLETED without re-holding the day, takes the miss off and lifts the pause below the limit', async () => {
      const result = await act('complete')
      expect(db.booking.update).toHaveBeenCalledWith({
        where: { id: 'bk_mia_today' },
        data: { status: 'COMPLETED', dayHold: null },
        select: expect.objectContaining({ id: true }),
      })
      expect(db.user.update).toHaveBeenCalledWith({ where: { id: 'persona_l2' }, data: { noShowCount: 1, bookingPaused: false } })
      expect(result).toMatchObject({ ok: true, booking: { status: 'COMPLETED' } })
    })

    it('reads the client after taking their lock, so it undoes from the counts as they are now', async () => {
      await act('complete')
      expect(db.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(db.user.findUniqueOrThrow.mock.invocationCallOrder[0])
    })

    it('a miss marked before the last clear-pause is undone without touching the count: the clear already forgave it (ADR 0088)', async () => {
      // Miss A, B (paused) → clear → miss C (count 1) → undo A: the count stays 1.
      db.booking.findFirst.mockResolvedValue({
        ...miaToday,
        date: '2026-11-10',
        status: 'NO_SHOW',
        noShowAt: new Date('2026-11-10T17:00:00Z'),
      } as never)
      db.user.findUniqueOrThrow.mockResolvedValue({
        ...mia,
        noShowCount: 1,
        bookingPaused: false,
        pauseClearedAt: new Date('2026-11-20T12:00:00Z'),
      } as never)
      const result = await act('complete')
      expect(db.booking.update).toHaveBeenCalledWith({
        where: { id: 'bk_mia_today' },
        data: { status: 'COMPLETED', dayHold: null },
        select: expect.objectContaining({ id: true }),
      })
      expect(db.user.update).not.toHaveBeenCalled()
      expect(result).toMatchObject({ ok: true, booking: { status: 'COMPLETED' } })
    })

    it('a miss marked after the last clear-pause does come off the count', async () => {
      db.booking.findFirst.mockResolvedValue({
        ...miaToday,
        date: '2026-11-24',
        status: 'NO_SHOW',
        noShowAt: new Date('2026-11-24T17:00:00Z'),
      } as never)
      db.user.findUniqueOrThrow.mockResolvedValue({
        ...mia,
        noShowCount: 1,
        bookingPaused: false,
        pauseClearedAt: new Date('2026-11-20T12:00:00Z'),
      } as never)
      await act('complete')
      expect(db.user.update).toHaveBeenCalledWith({ where: { id: 'persona_l2' }, data: { noShowCount: 0, bookingPaused: false } })
    })

    it("reads the visit's noShowAt and the client's pauseClearedAt to decide", async () => {
      await act('complete')
      expect(db.booking.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ select: expect.objectContaining({ noShowAt: true }) }),
      )
      expect(db.user.findUniqueOrThrow).toHaveBeenCalledWith(
        expect.objectContaining({ select: expect.objectContaining({ pauseClearedAt: true }) }),
      )
    })

    it('sends the client nothing', async () => {
      await act('complete')
      expect(notify).not.toHaveBeenCalled()
      expect(notifyOwner).not.toHaveBeenCalled()
    })

    it('reads the visit under the client lock, so a second concurrent tap sees COMPLETED and is a no-op', async () => {
      await act('complete')
      expect(db.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(db.booking.findFirst.mock.invocationCallOrder[0])
      vi.mocked(db.user.update).mockClear()
      db.booking.findFirst.mockResolvedValue({ ...miaToday, date: '2026-11-24', status: 'COMPLETED' } as never)
      expect(await act('complete')).toMatchObject({ ok: true })
      expect(db.user.update).not.toHaveBeenCalled()
    })
  })

  it('repeating an outcome is 200 with the booking as it is: no second count, no second text', async () => {
    db.booking.findFirst.mockResolvedValue({ ...miaToday, status: 'NO_SHOW' } as never)
    const result = await act('no_show')
    expect(result).toMatchObject({ ok: true, booking: { status: 'NO_SHOW' } })
    expect(db.booking.update).not.toHaveBeenCalled()
    expect(db.user.update).not.toHaveBeenCalled()
    expect(notify).not.toHaveBeenCalled()
  })
})

describe('cancelForRemoval', () => {
  // 10:00 on Tue 1 Dec in New York.
  const at = new Date('2026-12-01T15:00:00Z')
  const rows = [
    { id: 'bk_later_today', date: TODAY, startMinute: 660, status: 'BOOKED' },
    { id: 'bk_started', date: TODAY, startMinute: 600, status: 'BOOKED' },
    { id: 'bk_plus3', date: PLUS3, startMinute: 630, status: 'BOOKED' },
  ]

  beforeEach(() => {
    db.booking.findMany.mockResolvedValue(rows as never)
    db.booking.update.mockResolvedValue({} as never)
  })

  it('cancels every booked visit not yet started, by SYSTEM, freeing each day through holdState', async () => {
    const cancelled = await cancelForRemoval(prisma as never, { id: 'persona_l2', isDemo: false }, at, 'America/New_York')
    expect(db.booking.findMany).toHaveBeenCalledWith({
      where: { clientId: 'persona_l2', status: 'BOOKED', date: { gte: TODAY } },
      select: { id: true, date: true, startMinute: true, status: true },
    })
    expect(cancelled).toEqual([
      { id: 'bk_later_today', date: TODAY },
      { id: 'bk_plus3', date: PLUS3 },
    ])
    expect(db.booking.update).toHaveBeenCalledTimes(2)
    expect(db.booking.update).toHaveBeenCalledWith({
      where: { id: 'bk_plus3' },
      data: { status: 'CANCELLED', dayHold: null, cancelledBy: 'SYSTEM', cancelledAt: at },
    })
  })

  it('sends nothing: a removal sends no notice at all (ADR 0110)', async () => {
    await cancelForRemoval(prisma as never, { id: 'persona_l2', isDemo: false }, at, 'America/New_York')
    expect(notify).not.toHaveBeenCalled()
    expect(notifyOwner).not.toHaveBeenCalled()
  })
})

describe('the day-before reminder for a visit booked or moved onto tomorrow after 17:00 (ADR 0100)', () => {
  // 23:30 EST on Tue 1 Dec: the evening's last tick (23:00) has already run,
  // and from 17:00 tomorrow the job asks for the day after, so only this
  // inline send can remind the visit.
  const LATE = new Date('2026-12-02T04:30:00Z')
  const EVENING = new Date('2026-12-01T23:00:00Z') // 18:00 EST
  const reminderCalls = () => vi.mocked(notify).mock.calls.filter(([, event]) => event === 'reminder')
  let clientStatus = 'ACTIVE'
  let latestDate = TOMORROW
  // The re-read just before the reminder: the visit's status and its client's.
  const answerReads = () =>
    db.booking.findUnique.mockImplementation((async (args: { where: { id?: string }; select?: Record<string, unknown> }) => {
      if (!args.where.id) return null
      if (args.select?.client) return { status: latestStatus, date: latestDate, client: { status: clientStatus } }
      return { status: latestStatus, changeCount: latestChangeCount }
    }) as never)

  beforeEach(() => {
    clientStatus = 'ACTIVE'
    latestDate = TOMORROW
    answerReads()
  })

  // The confirmation (or "changed" text) is in flight when Yoyo removes the
  // client or the visit is cancelled: the address must not follow.
  const changeDuring = (event: string, change: () => void) =>
    vi.mocked(notify).mockImplementation((async (_to: string, e: string) => {
      if (e === event) change()
      return { status: 'sent', channels: ['record'] }
    }) as never)

  it.each([
    ['the visit is cancelled', () => (latestStatus = 'CANCELLED')],
    ['the client is removed', () => (clientStatus = 'REMOVED')],
    ['the client deletes their account', () => (clientStatus = 'DELETED')],
    ['the visit is moved to another day', () => (latestDate = PLUS3)],
  ])('booked at 23:30, then %s while the confirmation goes out: no reminder', async (_label, change) => {
    vi.mocked(now).mockReturnValue(LATE)
    changeDuring('booking_confirmed', change)

    await book({ date: TOMORROW })

    expect(vi.mocked(notify).mock.calls.map(([, e]) => e)).toContain('booking_confirmed')
    expect(reminderCalls()).toEqual([])
  })

  it('booked at 23:30 for tomorrow: the reminder goes out inline, under the same key the tick uses, after the confirmation', async () => {
    vi.mocked(now).mockReturnValue(LATE)

    await book({ date: TOMORROW, startMinute: 600 })

    expect(notify).toHaveBeenCalledWith('persona_l1', 'reminder', {
      key: `reminder:bk_new:${TOMORROW}`,
      data: { bookingId: 'bk_new', startMinute: 600, serviceName: 'Gel manicure' },
    })
    const order = vi.mocked(notify).mock.calls.map(([, event]) => event)
    expect(order.indexOf('booking_confirmed')).toBeLessThan(order.indexOf('reminder'))
    expect(sentBeforeCommit).toBe(false)
  })

  it('booked at 17:00 sharp for tomorrow: inline too', async () => {
    vi.mocked(now).mockReturnValue(new Date('2026-12-01T22:00:00Z'))
    await book({ date: TOMORROW })
    expect(reminderCalls()).toHaveLength(1)
  })

  it('booked for tomorrow before 17:00: left to the 17:00 tick', async () => {
    vi.mocked(now).mockReturnValue(new Date('2026-12-01T21:59:00Z')) // 16:59 EST
    await book({ date: TOMORROW })
    expect(reminderCalls()).toEqual([])
  })

  it('booked after 17:00 for a later date: no reminder now', async () => {
    vi.mocked(now).mockReturnValue(LATE)
    await book({ date: PLUS3 })
    expect(reminderCalls()).toEqual([])
  })

  it('the App Review account is never reminded', async () => {
    vi.mocked(now).mockReturnValue(LATE)
    db.user.findUniqueOrThrow.mockResolvedValue({ ...kara, isDemo: true } as never)
    await book({ date: TOMORROW })
    expect(reminderCalls()).toEqual([])
  })

  it('not when the booking was cancelled or removed before the sends ran', async () => {
    vi.mocked(now).mockReturnValue(LATE)
    latestStatus = 'CANCELLED'
    await book({ date: TOMORROW })
    expect(notify).not.toHaveBeenCalled()
  })

  it('a reminder send that throws still answers booked', async () => {
    vi.mocked(now).mockReturnValue(LATE)
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(notify).mockImplementation((async (_to: string, event: string) => {
      if (event === 'reminder') throw new Error('db down')
      return { status: 'sent', channels: ['record'] }
    }) as never)

    expect(await book({ date: TOMORROW })).toMatchObject({ ok: true })
    expect(reminderCalls()).toHaveLength(1)
    expect(error).toHaveBeenCalled()
    error.mockRestore()
  })

  // Everything after the commit is announcement: a database error there must
  // not turn a booking that already stands into a 500 the client retries.
  describe('a re-read after the commit that throws still answers booked (issue #124)', () => {
    const dbDown = (when: (args: { select?: Record<string, unknown> }) => boolean) =>
      db.booking.findUnique.mockImplementation((async (args: { where: { id?: string }; select?: Record<string, unknown> }) => {
        if (!args.where.id) return null
        if (when(args)) throw new Error('db down')
        if (args.select?.client) return { status: latestStatus, date: latestDate, client: { status: clientStatus } }
        return { status: latestStatus, changeCount: latestChangeCount }
      }) as never)

    it("the reminder's re-read: booked, confirmed, no reminder, the error logged", async () => {
      vi.mocked(now).mockReturnValue(LATE)
      const error = vi.spyOn(console, 'error').mockImplementation(() => {})
      dbDown((args) => Boolean(args.select?.client))

      expect(await book({ date: TOMORROW })).toMatchObject({ ok: true, booking: { id: 'bk_new' } })
      expect(vi.mocked(notify).mock.calls.map(([, e]) => e)).toContain('booking_confirmed')
      expect(reminderCalls()).toEqual([])
      expect(error).toHaveBeenCalled()
      error.mockRestore()
    })

    it('the still-booked re-read before the confirmation: booked, the error logged', async () => {
      vi.mocked(now).mockReturnValue(LATE)
      const error = vi.spyOn(console, 'error').mockImplementation(() => {})
      dbDown((args) => args.select?.status === true && !args.select?.client)

      expect(await book({ date: TOMORROW })).toMatchObject({ ok: true, booking: { id: 'bk_new' } })
      // Unknown whether the visit still stands, so nothing is announced.
      expect(notify).not.toHaveBeenCalled()
      expect(notifyOwner).not.toHaveBeenCalled()
      expect(error).toHaveBeenCalled()
      error.mockRestore()
    })

    it('the latest-change re-read after a move: moved, the error logged', async () => {
      vi.mocked(now).mockReturnValue(EVENING)
      const error = vi.spyOn(console, 'error').mockImplementation(() => {})
      db.booking.findFirst.mockResolvedValue({ ...karaTomorrow, date: PLUS5 } as never)
      db.booking.count.mockResolvedValue(1)
      db.booking.findUnique.mockImplementation((async (args: { select?: Record<string, unknown> }) => {
        if (args.select?.changeCount || args.select?.client) throw new Error('db down')
        return null
      }) as never)

      expect(await changeBooking('persona_l1', 'bk_kara_tomorrow', { date: TOMORROW })).toMatchObject({
        ok: true,
        booking: { id: 'bk_kara_tomorrow', date: TOMORROW },
      })
      // Unknown whether this change is still the latest, so nothing is announced.
      expect(notify).not.toHaveBeenCalled()
      expect(notifyOwner).not.toHaveBeenCalled()
      expect(error).toHaveBeenCalled()
      error.mockRestore()
    })

    it("the reminder's re-read after a move onto tomorrow: moved, the error logged", async () => {
      vi.mocked(now).mockReturnValue(EVENING)
      const error = vi.spyOn(console, 'error').mockImplementation(() => {})
      db.booking.findFirst.mockResolvedValue({ ...karaTomorrow, date: PLUS5 } as never)
      db.booking.count.mockResolvedValue(1)
      db.booking.findUnique.mockImplementation((async (args: { select?: Record<string, unknown> }) => {
        if (args.select?.client) throw new Error('db down')
        return args.select?.changeCount ? { changeCount: latestChangeCount, status: latestStatus } : null
      }) as never)

      expect(await changeBooking('persona_l1', 'bk_kara_tomorrow', { date: TOMORROW })).toMatchObject({ ok: true })
      expect(vi.mocked(notify).mock.calls.map(([, e]) => e)).toContain('booking_changed')
      expect(reminderCalls()).toEqual([])
      expect(error).toHaveBeenCalled()
      error.mockRestore()
    })
  })

  describe('changeBooking', () => {
    beforeEach(() => {
      db.booking.findFirst.mockResolvedValue({ ...karaTomorrow, date: PLUS5 } as never)
      db.booking.count.mockResolvedValue(1)
      // By id with no select is the day-hold read in this flow: free.
      db.booking.findUnique.mockImplementation((async (args: { where: { id?: string }; select?: Record<string, unknown> }) => {
        if (args.select?.client) return { status: latestStatus, date: latestDate, client: { status: clientStatus } }
        return args.select?.changeCount ? { changeCount: latestChangeCount, status: latestStatus } : null
      }) as never)
    })

    it('moved onto tomorrow at 18:00, then the client is removed while the "changed" text goes out: no reminder', async () => {
      vi.mocked(now).mockReturnValue(EVENING)
      changeDuring('booking_changed', () => (clientStatus = 'REMOVED'))

      await changeBooking('persona_l1', 'bk_kara_tomorrow', { date: TOMORROW })

      expect(vi.mocked(notify).mock.calls.map(([, e]) => e)).toContain('booking_changed')
      expect(reminderCalls()).toEqual([])
    })

    it('moved from +5 onto tomorrow at 18:00: reminded for the new date, after the "changed" text', async () => {
      vi.mocked(now).mockReturnValue(EVENING)

      await changeBooking('persona_l1', 'bk_kara_tomorrow', { date: TOMORROW })

      expect(notify).toHaveBeenCalledWith('persona_l1', 'reminder', {
        key: `reminder:bk_kara_tomorrow:${TOMORROW}`,
        data: { bookingId: 'bk_kara_tomorrow', startMinute: 600, serviceName: 'Gel manicure' },
      })
      const order = vi.mocked(notify).mock.calls.map(([, event]) => event)
      expect(order.indexOf('booking_changed')).toBeLessThan(order.indexOf('reminder'))
    })

    it('moved onto tomorrow before 17:00: left to the tick', async () => {
      await changeBooking('persona_l1', 'bk_kara_tomorrow', { date: TOMORROW }) // 09:00
      expect(reminderCalls()).toEqual([])
    })

    it('moved to a later date after 17:00: no reminder now', async () => {
      vi.mocked(now).mockReturnValue(EVENING)
      await changeBooking('persona_l1', 'bk_kara_tomorrow', { date: PLUS3 })
      expect(reminderCalls()).toEqual([])
    })

    it('a change a later one has overtaken sends no reminder of its own', async () => {
      vi.mocked(now).mockReturnValue(EVENING)
      latestChangeCount = 2
      await changeBooking('persona_l1', 'bk_kara_tomorrow', { date: TOMORROW })
      expect(notify).not.toHaveBeenCalled()
    })
  })
})
