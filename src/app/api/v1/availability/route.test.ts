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

const mockPrisma = vi.mocked(prisma, true)
const mockAuthenticate = vi.mocked(authenticate)

const mia = { id: 'persona_l2', role: 'CLIENT', status: 'ACTIVE', termsVersion: 1 }
const settingsRow = {
  timezone: 'America/New_York',
  dayStartMinute: 540,
  dayEndMinute: 840,
  slotStepMinutes: 30,
  bookingWindowDays: 28,
  termsVersion: 1,
  address: '123 Example Lane',
}
// 22:00 on 1 Dec in New York is already 2 Dec in UTC, so this also checks
// that "today" is the studio's, not UTC's.
const TODAY = '2026-12-01'
const TOMORROW = '2026-12-02'
const SUNDAY = '2026-12-06'
const WINDOW_END = '2026-12-29'

const get = (query = '') =>
  GET(new Request(`http://localhost:3000/api/v1/availability${query}`, { headers: { authorization: 'Bearer t' } }))

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(now).mockReturnValue(new Date('2026-12-02T03:00:00Z'))
  mockPrisma.settings.upsert.mockResolvedValue(settingsRow as never)
  mockPrisma.closedDay.findMany.mockResolvedValue([{ date: SUNDAY }] as never)
  mockPrisma.booking.findMany.mockResolvedValue([{ dayHold: TOMORROW }] as never)
  mockPrisma.service.findMany.mockResolvedValue([{ id: 'svc_gel', name: 'Gel', priceCents: 4500, durationMinutes: 60 }] as never)
  mockAuthenticate.mockResolvedValue({ user: mia, via: 'bearer' } as never)
})

describe('GET /api/v1/availability', () => {
  it('is 401 signed_out without a session', async () => {
    mockAuthenticate.mockResolvedValue(null)
    expect((await get()).status).toBe(401)
    expect(mockPrisma.booking.findMany).not.toHaveBeenCalled()
  })

  it('is 403 for a member who has not accepted new terms', async () => {
    mockAuthenticate.mockResolvedValue({ user: { ...mia, termsVersion: 0 }, via: 'bearer' } as never)
    expect((await get()).status).toBe(403)
  })

  it('lists every date from tomorrow to the window end with its state, never today', async () => {
    const res = await get(`?from=${TODAY}&to=2026-12-29`)
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    const { dates } = await res.json()

    expect(dates).toHaveLength(28)
    expect(dates[0]).toEqual({ date: TOMORROW, state: 'taken' })
    expect(dates.at(-1)).toEqual({ date: WINDOW_END, state: 'bookable' })
    expect(dates.find((d: { date: string }) => d.date === SUNDAY)).toEqual({ date: SUNDAY, state: 'closed' })
    expect(dates.find((d: { date: string }) => d.date === '2026-12-04')).toEqual({ date: '2026-12-04', state: 'bookable' })
    expect(dates.map((d: { date: string }) => d.date)).not.toContain(TODAY)
  })

  it('defaults to the whole window and clamps a wider range to it', async () => {
    const all = (await (await get()).json()).dates
    const wide = (await (await get('?from=2026-01-01&to=2027-12-31')).json()).dates
    expect(all).toHaveLength(28)
    expect(wide).toEqual(all)
  })

  it('narrows to from..to inside the window', async () => {
    const { dates } = await (await get('?from=2026-12-05&to=2026-12-07')).json()
    expect(dates).toEqual([
      { date: '2026-12-05', state: 'bookable' },
      { date: SUNDAY, state: 'closed' },
      { date: '2026-12-07', state: 'bookable' },
    ])
  })

  it('is 400 invalid_date for a from or to that is not a real date', async () => {
    for (const q of ['?from=tomorrow', '?to=2026-02-30', '?from=2026-12-1']) {
      const res = await get(q)
      expect(res.status).toBe(400)
      expect(res.headers.get('cache-control')).toBe('private, no-store')
      expect((await res.json()).error).toBe('invalid_date')
    }
  })

  it('reads only the held days in the window, never whose they are', async () => {
    const { dates } = await (await get()).json()
    expect(mockPrisma.booking.findMany).toHaveBeenCalledWith({
      where: { dayHold: { gt: TODAY, lte: WINDOW_END } },
      select: { dayHold: true },
    })
    expect(mockPrisma.closedDay.findMany).toHaveBeenCalledWith({
      where: { date: { gt: TODAY, lte: WINDOW_END } },
      select: { date: true },
    })
    for (const d of dates) expect(Object.keys(d).sort()).toEqual(['date', 'state'])
    expect(JSON.stringify(dates)).not.toMatch(/persona|client|kara/i)
  })

  it("excludeBookingId leaves out the caller's own booking only, so their day shows bookable", async () => {
    // The database applies the NOT; here it returns what it would for Kara's own booking.
    mockAuthenticate.mockResolvedValue({ user: { ...mia, id: 'persona_l1' }, via: 'bearer' } as never)
    mockPrisma.booking.findMany.mockResolvedValue([] as never)

    const { dates } = await (await get('?excludeBookingId=bk_kara_tomorrow')).json()
    expect(mockPrisma.booking.findMany).toHaveBeenCalledWith({
      where: { dayHold: { gt: TODAY, lte: WINDOW_END }, NOT: { id: 'bk_kara_tomorrow', clientId: 'persona_l1' } },
      select: { dayHold: true },
    })
    expect(dates[0]).toEqual({ date: TOMORROW, state: 'bookable' })
  })

  it('reports open days closed when no active service fits: no dead-end days (ADR 0067)', async () => {
    mockPrisma.service.findMany.mockResolvedValue([] as never)
    const { dates } = await (await get()).json()
    expect(dates.filter((d: { state: string }) => d.state === 'bookable')).toEqual([])
    expect(dates.find((d: { date: string }) => d.date === '2026-12-04')).toEqual({ date: '2026-12-04', state: 'closed' })
    expect(dates[0]).toEqual({ date: TOMORROW, state: 'closed' })
  })

  it('says menuFits: true when an active service fits the day, so closed means closed (#197)', async () => {
    const body = await (await get()).json()
    expect(body.menuFits).toBe(true)
    expect(Object.keys(body).sort()).toEqual(['dates', 'menuFits'])
  })

  it('says menuFits: false with an empty menu, so the app can tell it from fully booked (#197)', async () => {
    mockPrisma.service.findMany.mockResolvedValue([] as never)
    const body = await (await get()).json()
    expect(body.menuFits).toBe(false)
    // Only a flag: never why, or anything about the services beyond what /services lists.
    expect(Object.keys(body).sort()).toEqual(['dates', 'menuFits'])
  })

  it('says menuFits: false when every service is longer than the day (#197)', async () => {
    mockPrisma.service.findMany.mockResolvedValue([{ id: 'svc_long', name: 'Long', priceCents: 9000, durationMinutes: 330 }] as never)
    expect((await (await get()).json()).menuFits).toBe(false)
  })
})
