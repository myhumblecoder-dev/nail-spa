import { describe, it, expect, vi, beforeEach } from 'vitest'
import { GET } from './route'
import { prisma } from '@/lib/db'
import { authenticate } from '@/lib/apiAuth'
import { now } from '@/lib/clock'

vi.mock('@/lib/db', () => ({
  prisma: {
    settings: { upsert: vi.fn() },
    closedDay: { findMany: vi.fn() },
    booking: { findMany: vi.fn() },
    service: { findMany: vi.fn() },
  },
}))
vi.mock('@/lib/apiAuth', () => ({ authenticate: vi.fn() }))
vi.mock('@/lib/clock', () => ({ now: vi.fn() }))

const db = vi.mocked(prisma, true)
const mockAuthenticate = vi.mocked(authenticate)

const admitted = { status: 'ACTIVE', termsVersion: 1 }
const yoyo = { id: 'persona_owner', role: 'OWNER', ...admitted }
const kara = { id: 'persona_l1', role: 'CLIENT', ...admitted }
const settings = {
  timezone: 'America/New_York',
  bookingWindowDays: 28,
  termsVersion: 1,
  dayStartMinute: 540,
  dayEndMinute: 840,
  slotStepMinutes: 30,
}

const TODAY = '2026-12-01'
const PLUS3 = '2026-12-04'

const row = (over: Record<string, unknown>) => ({
  id: 'bk_kara_plus3',
  clientId: 'persona_l1',
  client: { name: 'Kara Lee' },
  date: PLUS3,
  startMinute: 630,
  serviceName: 'Gel manicure',
  durationMinutes: 60,
  priceCents: 4500,
  status: 'BOOKED',
  paidAt: null,
  ...over,
})

const get = (query = '') =>
  GET(new Request(`http://localhost:3000/api/v1/owner/calendar${query}`, { headers: { authorization: 'Bearer t' } }))

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(now).mockReturnValue(new Date('2026-12-01T14:00:00Z'))
  db.settings.upsert.mockResolvedValue(settings as never)
  mockAuthenticate.mockResolvedValue({ user: yoyo, via: 'bearer' } as never)
  db.closedDay.findMany.mockResolvedValue([])
  db.booking.findMany.mockResolvedValue([])
  db.service.findMany.mockResolvedValue([{ id: 'svc_gel', name: 'Gel', priceCents: 4500, durationMinutes: 60 }] as never)
})

describe('GET /api/v1/owner/calendar', () => {
  it('is 403 for a client and reads nothing', async () => {
    mockAuthenticate.mockResolvedValue({ user: kara, via: 'bearer' } as never)
    const res = await get(`?from=${TODAY}&to=${PLUS3}`)
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: 'forbidden' })
    expect(db.booking.findMany).not.toHaveBeenCalled()
  })

  it('is 401 signed out', async () => {
    mockAuthenticate.mockResolvedValue(null)
    expect((await get()).status).toBe(401)
  })

  it("shows Kara's new booking on its day with her name, time, service, price and status", async () => {
    db.booking.findMany.mockResolvedValue([row({})] as never)
    const res = await get(`?from=${TODAY}&to=2026-12-29`)
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    const { days } = await res.json()
    expect(days).toHaveLength(29)
    expect(days[0]).toEqual({ date: TODAY, closed: false })
    expect(days.find((d: { date: string }) => d.date === PLUS3)).toEqual({
      date: PLUS3,
      closed: false,
      booking: {
        id: 'bk_kara_plus3',
        clientId: 'persona_l1',
        clientName: 'Kara Lee',
        date: PLUS3,
        startMinute: 630,
        serviceName: 'Gel manicure',
        durationMinutes: 60,
        priceCents: 4500,
        status: 'BOOKED',
        paidAt: null,
      },
    })
  })

  it('reads only real clients\' visits in the range, never cancelled ones or the demo account\'s', async () => {
    await get(`?from=${TODAY}&to=${PLUS3}`)
    expect(db.booking.findMany).toHaveBeenCalledWith({
      where: { date: { gte: TODAY, lte: PLUS3 }, status: { not: 'CANCELLED' }, client: { isDemo: false } },
      select: expect.objectContaining({ id: true, client: { select: { name: true } } }),
      orderBy: [{ date: 'asc' }, { updatedAt: 'desc' }],
    })
    expect(db.closedDay.findMany).toHaveBeenCalledWith({ where: { date: { gte: TODAY, lte: PLUS3 } } })
  })

  it('a closed day says so with its note; a day with a no-show and a new booking shows the booking', async () => {
    db.closedDay.findMany.mockResolvedValue([
      { date: '2026-12-02', note: 'Away' },
      { date: '2026-12-03', note: null },
    ] as never)
    db.booking.findMany.mockResolvedValue([
      row({ id: 'bk_missed', status: 'NO_SHOW' }),
      row({ id: 'bk_rebooked', status: 'BOOKED' }),
    ] as never)
    const { days } = await (await get(`?from=${TODAY}&to=${PLUS3}`)).json()
    expect(days).toEqual([
      { date: TODAY, closed: false },
      { date: '2026-12-02', closed: true, closedNote: 'Away' },
      { date: '2026-12-03', closed: true },
      expect.objectContaining({ date: PLUS3, booking: expect.objectContaining({ id: 'bk_rebooked' }) }),
    ])
  })

  it('a deleted account\'s past visit still shows, as "Former client"', async () => {
    db.booking.findMany.mockResolvedValue([row({ client: { name: null }, status: 'COMPLETED' })] as never)
    const { days } = await (await get(`?from=${TODAY}&to=${PLUS3}`)).json()
    expect(days[3].booking.clientName).toBe('Former client')
  })

  it('says menuIssue: null when clients can book something (#197)', async () => {
    const body = await (await get(`?from=${TODAY}&to=${PLUS3}`)).json()
    expect(body.menuIssue).toBeNull()
    expect(db.service.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { active: true } }))
  })

  it('says menuIssue: no_services with nothing active on the menu (#197)', async () => {
    db.service.findMany.mockResolvedValue([] as never)
    expect((await (await get(`?from=${TODAY}&to=${PLUS3}`)).json()).menuIssue).toBe('no_services')
  })

  it('says menuIssue: none_fit_hours when every active service is longer than the day (#197)', async () => {
    db.service.findMany.mockResolvedValue([{ id: 'svc_long', name: 'Long', priceCents: 9000, durationMinutes: 330 }] as never)
    expect((await (await get(`?from=${TODAY}&to=${PLUS3}`)).json()).menuIssue).toBe('none_fit_hours')
  })

  it('defaults to today through the booking window', async () => {
    const { days } = await (await get()).json()
    expect(days[0].date).toBe(TODAY)
    expect(days.at(-1).date).toBe('2026-12-29')
  })

  it('400 invalid_date for a date that is not YYYY-MM-DD', async () => {
    const res = await get('?from=2026-02-30')
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ error: 'invalid_date' })
  })

  it('400 invalid_range when to is before from, or the range is over 92 days', async () => {
    expect(await (await get(`?from=${PLUS3}&to=${TODAY}`)).json()).toMatchObject({ error: 'invalid_range' })
    expect((await get(`?from=${TODAY}&to=2027-03-04`)).status).toBe(400)
    expect((await get(`?from=${TODAY}&to=2027-03-03`)).status).toBe(200)
  })
})
