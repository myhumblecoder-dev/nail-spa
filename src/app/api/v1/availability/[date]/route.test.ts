import { describe, it, expect, vi, beforeEach } from 'vitest'
import { GET } from './route'
import { prisma } from '@/lib/db'
import { authenticate } from '@/lib/apiAuth'
import { now } from '@/lib/clock'
import { SERVICE_SELECT } from '@/lib/dto'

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

const mia = { id: 'persona_l2', role: 'CLIENT', status: 'ACTIVE', phoneVerifiedAt: new Date('2026-11-01T00:00:00Z'), termsVersion: 1 }
const settingsRow = {
  timezone: 'America/New_York',
  dayStartMinute: 540,
  dayEndMinute: 840,
  slotStepMinutes: 30,
  bookingWindowDays: 28,
  termsVersion: 1,
}
const TODAY = '2026-12-01'
const TOMORROW = '2026-12-02'
const PLUS_3 = '2026-12-04'
const SUNDAY = '2026-12-06'

const menu = [
  { id: 'svc_gel', name: 'Gel manicure', priceCents: 4500, durationMinutes: 60 },
  { id: 'svc_polish', name: 'Classic manicure', priceCents: 3000, durationMinutes: 45 },
  { id: 'svc_pedicure', name: 'Spa pedicure', priceCents: 5500, durationMinutes: 60 },
  { id: 'svc_fullset', name: 'Gel full set', priceCents: 7500, durationMinutes: 90 },
]

const get = (date: string, query = '') =>
  GET(new Request(`http://localhost:3000/api/v1/availability/${date}${query}`, { headers: { authorization: 'Bearer t' } }), {
    params: Promise.resolve({ date }),
  })

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(now).mockReturnValue(new Date('2026-12-01T15:00:00Z'))
  mockPrisma.settings.upsert.mockResolvedValue(settingsRow as never)
  mockPrisma.closedDay.findMany.mockResolvedValue([{ date: SUNDAY }] as never)
  mockPrisma.booking.findMany.mockResolvedValue([{ dayHold: TOMORROW }] as never)
  mockPrisma.service.findMany.mockResolvedValue(menu as never)
  mockAuthenticate.mockResolvedValue({ user: mia, via: 'bearer' } as never)
})

describe('GET /api/v1/availability/[date]', () => {
  it('is 401 signed_out without a session', async () => {
    mockAuthenticate.mockResolvedValue(null)
    expect((await get(PLUS_3)).status).toBe(401)
  })

  it('gives the start times of a bookable day, each with the services that end by close', async () => {
    const res = await get(PLUS_3)
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    const body = await res.json()

    expect(body.date).toBe(PLUS_3)
    expect(body.starts[0]).toEqual({ minute: 540, serviceIds: ['svc_gel', 'svc_polish', 'svc_pedicure', 'svc_fullset'] })
    expect(body.starts.find((s: { minute: number }) => s.minute === 750).serviceIds).toContain('svc_fullset')
    const withFullset = body.starts.filter((s: { serviceIds: string[] }) => s.serviceIds.includes('svc_fullset'))
    expect(withFullset.at(-1).minute).toBe(750)
    expect(body.starts.at(-1)).toEqual({ minute: 780, serviceIds: ['svc_gel', 'svc_polish', 'svc_pedicure'] })
    expect(Object.keys(body).sort()).toEqual(['date', 'starts'])
  })

  it('reads the active menu in its order', async () => {
    await get(PLUS_3)
    expect(mockPrisma.service.findMany).toHaveBeenCalledWith({
      where: { active: true },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      select: SERVICE_SELECT,
    })
  })

  it('answers one identical 404 not_bookable for today, the past, closed, taken, beyond the window and nonsense', async () => {
    const bodies = new Set<string>()
    for (const date of [TODAY, '2026-11-20', SUNDAY, TOMORROW, '2026-12-30', '2026-02-30', 'tomorrow']) {
      const res = await get(date)
      expect(res.status, date).toBe(404)
      expect(res.headers.get('cache-control'), date).toBe('private, no-store')
      bodies.add(await res.text())
    }
    expect([...bodies]).toEqual([JSON.stringify({ error: 'not_bookable' })])
  })

  it('404s the same way on an open day where no active service fits (empty menu, or all too long)', async () => {
    for (const services of [[], [{ id: 'long', name: 'Long', priceCents: 1, durationMinutes: 330 }]]) {
      mockPrisma.service.findMany.mockResolvedValue(services as never)
      const res = await get(PLUS_3)
      expect(res.status).toBe(404)
      expect(res.headers.get('cache-control')).toBe('private, no-store')
      expect(await res.text()).toBe(JSON.stringify({ error: 'not_bookable' }))
    }
  })

  it("excludeBookingId frees the caller's own day only", async () => {
    mockAuthenticate.mockResolvedValue({ user: { ...mia, id: 'persona_l1' }, via: 'bearer' } as never)
    mockPrisma.booking.findMany.mockResolvedValue([] as never)

    const res = await get(TOMORROW, '?excludeBookingId=bk_kara_tomorrow')
    expect(res.status).toBe(200)
    expect(mockPrisma.booking.findMany).toHaveBeenCalledWith({
      where: { dayHold: { gt: TODAY, lte: '2026-12-29' }, NOT: { id: 'bk_kara_tomorrow', clientId: 'persona_l1' } },
      select: { dayHold: true },
    })
  })
})
