import { describe, it, expect, vi, beforeEach } from 'vitest'
import { GET } from './route'
import { prisma } from '@/lib/db'
import { authenticate } from '@/lib/apiAuth'
import { now } from '@/lib/clock'

vi.mock('@/lib/db', () => ({
  prisma: {
    settings: { upsert: vi.fn() },
    closedDay: { findUnique: vi.fn() },
    booking: { findMany: vi.fn() },
    service: { findMany: vi.fn() },
    clientNote: { count: vi.fn() },
    joinRequest: { count: vi.fn() },
    user: { count: vi.fn() },
  },
}))
vi.mock('@/lib/apiAuth', () => ({ authenticate: vi.fn() }))
vi.mock('@/lib/clock', () => ({ now: vi.fn() }))

const db = vi.mocked(prisma, true)
const mockAuthenticate = vi.mocked(authenticate)

const admitted = { status: 'ACTIVE', termsVersion: 1 }
const yoyo = { id: 'persona_owner', role: 'OWNER', ...admitted }
const mia = { id: 'persona_l2', role: 'CLIENT', ...admitted }
const settings = {
  timezone: 'America/New_York',
  bookingWindowDays: 28,
  termsVersion: 1,
  dayStartMinute: 540,
  dayEndMinute: 840,
  slotStepMinutes: 30,
}

// 11:00 in New York on Tue 1 Dec.
const TODAY = '2026-12-01'

const row = (over: Record<string, unknown>) => ({
  id: 'bk_kara_today',
  clientId: 'persona_l1',
  client: { name: 'Kara Lee' },
  date: TODAY,
  startMinute: 600,
  serviceName: 'Gel manicure',
  durationMinutes: 60,
  priceCents: 4500,
  status: 'BOOKED',
  paidAt: null,
  ...over,
})

const get = () => GET(new Request('http://localhost:3000/api/v1/owner/today', { headers: { authorization: 'Bearer t' } }))

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(now).mockReturnValue(new Date('2026-12-01T16:00:00Z'))
  db.settings.upsert.mockResolvedValue(settings as never)
  mockAuthenticate.mockResolvedValue({ user: yoyo, via: 'bearer' } as never)
  db.closedDay.findUnique.mockResolvedValue(null)
  db.booking.findMany.mockResolvedValue([])
  db.clientNote.count.mockResolvedValue(0)
  db.joinRequest.count.mockResolvedValue(0)
  db.user.count.mockResolvedValue(0)
  db.service.findMany.mockResolvedValue([{ id: 'svc_gel', name: 'Gel', priceCents: 4500, durationMinutes: 60 }] as never)
})

describe('GET /api/v1/owner/today', () => {
  it('is 403 for a client', async () => {
    mockAuthenticate.mockResolvedValue({ user: mia, via: 'bearer' } as never)
    const res = await get()
    expect(res.status).toBe(403)
    expect(db.booking.findMany).not.toHaveBeenCalled()
  })

  it("an empty day: today's date, open, nothing needing her", async () => {
    const res = await get()
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(await res.json()).toEqual({
      date: TODAY,
      closed: false,
      notesCount: 0,
      needsYou: { requests: 0, unpaid: [], unreadThreads: 0 },
      menuIssue: null,
    })
  })

  it('says menuIssue: no_services with nothing active on the menu, so Today can prompt her (#197)', async () => {
    db.service.findMany.mockResolvedValue([] as never)
    expect((await (await get()).json()).menuIssue).toBe('no_services')
    expect(db.service.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { active: true } }))
  })

  it('says menuIssue: none_fit_hours when every active service is longer than the day (#197)', async () => {
    db.service.findMany.mockResolvedValue([{ id: 'svc_long', name: 'Long', priceCents: 9000, durationMinutes: 330 }] as never)
    expect((await (await get()).json()).menuIssue).toBe('none_fit_hours')
  })

  it("today's visit with how many private notes she has on that client", async () => {
    db.booking.findMany.mockImplementation((async (args: { where: { date?: unknown } }) =>
      args.where.date === TODAY ? [row({})] : []) as never)
    db.clientNote.count.mockResolvedValue(3)
    const body = await (await get()).json()
    expect(body.booking).toEqual({
      id: 'bk_kara_today',
      clientId: 'persona_l1',
      clientName: 'Kara Lee',
      date: TODAY,
      startMinute: 600,
      serviceName: 'Gel manicure',
      durationMinutes: 60,
      priceCents: 4500,
      status: 'BOOKED',
      paidAt: null,
    })
    expect(body.notesCount).toBe(3)
    expect(db.clientNote.count).toHaveBeenCalledWith({ where: { clientId: 'persona_l1' } })
    expect(db.booking.findMany).toHaveBeenCalledWith({
      where: { date: TODAY, status: { not: 'CANCELLED' }, client: { isDemo: false } },
      select: expect.objectContaining({ id: true }),
      orderBy: [{ date: 'asc' }, { updatedAt: 'desc' }],
    })
  })

  it('needsYou.unreadThreads: clients (not the demo account) with a message she has not read', async () => {
    db.user.count.mockResolvedValue(2)
    const body = await (await get()).json()
    expect(body.needsYou.unreadThreads).toBe(2)
    expect(db.user.count).toHaveBeenCalledWith({
      where: { role: 'CLIENT', isDemo: false, messages: { some: { fromOwner: false, readAt: null, system: false } } },
    })
  })

  it('a closed today says so', async () => {
    db.closedDay.findUnique.mockResolvedValue({ date: TODAY, note: 'Sick' } as never)
    expect(await (await get()).json()).toMatchObject({ closed: true, closedNote: 'Sick' })
  })

  it('needsYou: requests waiting on her, and every unpaid visit that has happened, latest first', async () => {
    db.joinRequest.count.mockResolvedValue(2)
    db.booking.findMany.mockImplementation((async (args: { where: { date?: unknown } }) =>
      args.where.date === TODAY
        ? []
        : [
            // In the query's order, latest first.
            // Today 13:00: not yet.
            row({ id: 'bk_later', date: TODAY, startMinute: 780, status: 'BOOKED' }),
            // Today 09:00–10:00, over by 11:00.
            row({ id: 'bk_morning', date: TODAY, startMinute: 540, status: 'BOOKED' }),
            // Done and unpaid.
            row({ id: 'bk_mia_last_week', clientId: 'persona_l2', client: { name: 'Mia Chen' }, date: '2026-11-24', status: 'COMPLETED', priceCents: 6000 }),
            // Never marked, but its day has passed: owed too.
            row({ id: 'bk_old', date: '2026-11-20', status: 'BOOKED' }),
          ]) as never)
    const body = await (await get()).json()
    expect(body.needsYou).toEqual({
      requests: 2,
      unpaid: [
        { bookingId: 'bk_morning', clientName: 'Kara Lee', priceCents: 4500, date: TODAY },
        { bookingId: 'bk_mia_last_week', clientName: 'Mia Chen', priceCents: 6000, date: '2026-11-24' },
        { bookingId: 'bk_old', clientName: 'Kara Lee', priceCents: 4500, date: '2026-11-20' },
      ],
      unreadThreads: 0,
    })
    expect(db.joinRequest.count).toHaveBeenCalledWith({ where: { status: 'WITH_OWNER' } })
    expect(db.booking.findMany).toHaveBeenCalledWith({
      where: { paidAt: null, status: { in: ['BOOKED', 'COMPLETED'] }, date: { lte: TODAY }, client: { isDemo: false } },
      select: expect.objectContaining({ id: true }),
      orderBy: [{ date: 'desc' }, { startMinute: 'desc' }],
      take: 100,
    })
  })
})
