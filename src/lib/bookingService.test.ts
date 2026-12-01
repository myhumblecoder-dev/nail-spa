import { describe, it, expect, vi, beforeEach } from 'vitest'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db'
import { now } from '@/lib/clock'
import { notify, notifyOwner } from '@/lib/notify'
import { createBooking, changeBooking, cancelBooking, listBookings } from './bookingService'

vi.mock('@/lib/db', () => ({
  prisma: {
    $transaction: vi.fn(),
    $queryRaw: vi.fn(),
    settings: { upsert: vi.fn() },
    user: { findUniqueOrThrow: vi.fn() },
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
  address: '1 Secret Lane',
}
const kara = { id: 'persona_l1', name: 'Kara Lee', status: 'ACTIVE', bookingPaused: false, isDemo: false }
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
  db.user.findUniqueOrThrow.mockResolvedValue(kara as never)
  db.service.findUnique.mockResolvedValue(gel as never)
  db.closedDay.findUnique.mockResolvedValue(null)
  db.booking.count.mockResolvedValue(0)
  db.booking.findUnique.mockResolvedValue(null)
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
    return { status: 'sent', channels: ['sms'] }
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
    expect(lockQuery()).toMatch(/SELECT .* FROM "User" WHERE "id" = \? FOR UPDATE/)
    expect(db.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(db.booking.count.mock.invocationCallOrder[0])
    expect(db.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(db.user.findUniqueOrThrow.mock.invocationCallOrder[0])
  })

  it('counts upcoming visits as BOOKED from today on', async () => {
    await book()
    expect(db.booking.count).toHaveBeenCalledWith({
      where: { clientId: 'persona_l1', status: 'BOOKED', date: { gte: TODAY } },
    })
  })

  it('sends the confirmation text and the owner push after the commit, each with its key', async () => {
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

  it('sends one "changed" text and one owner push, keyed by the change count, after the commit', async () => {
    await changeBooking('persona_l1', 'bk_kara_tomorrow', { date: PLUS5, startMinute: 630 })
    expect(notify).toHaveBeenCalledWith('persona_l1', 'booking_changed', {
      key: 'booking-change:bk_kara_tomorrow:1',
      data: { date: PLUS5, startMinute: 630 },
    })
    expect(notifyOwner).toHaveBeenCalledWith('owner_booking_moved', {
      key: 'owner-booking-moved:bk_kara_tomorrow:1',
      data: { clientId: 'persona_l1', clientName: 'Kara Lee', date: PLUS5, startMinute: 630 },
    })
    expect(sentBeforeCommit).toBe(false)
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

  it('texts the client and pushes Yoyo "Cancelled", after the commit', async () => {
    await cancelBooking('persona_l1', 'bk_kara_tomorrow')
    expect(notify).toHaveBeenCalledWith('persona_l1', 'booking_cancelled_by_client', {
      key: 'booking-cancel:bk_kara_tomorrow',
      data: { date: TOMORROW },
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

    const { upcoming, past } = await listBookings('persona_l1')
    expect(db.booking.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { clientId: 'persona_l1' }, select: expect.objectContaining({ id: true }) }),
    )
    expect(upcoming.map((b) => b.id)).toEqual(['today', 'bk_kara_tomorrow'])
    expect(past.map((b) => b.id)).toEqual(['cancelled', 'old', 'older'])
    expect(JSON.stringify({ upcoming, past })).not.toContain('Secret Lane')
  })
})
