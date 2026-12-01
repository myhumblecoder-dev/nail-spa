import { describe, it, expect, vi, beforeEach } from 'vitest'
import { PATCH, DELETE } from './route'
import { prisma } from '@/lib/db'
import { authenticate } from '@/lib/apiAuth'
import { changeBooking, cancelBooking } from '@/lib/bookingService'

vi.mock('@/lib/db', () => ({ prisma: { settings: { upsert: vi.fn() } } }))
vi.mock('@/lib/apiAuth', () => ({ authenticate: vi.fn() }))
vi.mock('@/lib/bookingService', () => ({ changeBooking: vi.fn(), cancelBooking: vi.fn() }))

const mockPrisma = vi.mocked(prisma, true)
const mockAuthenticate = vi.mocked(authenticate)

const kara = { id: 'persona_l1', role: 'CLIENT', status: 'ACTIVE', phoneVerifiedAt: new Date('2026-11-01T00:00:00Z'), termsVersion: 1 }
const mia = { ...kara, id: 'persona_l2' }
const dto = {
  id: 'bk_kara_tomorrow',
  date: '2026-12-06',
  startMinute: 600,
  serviceName: 'Gel manicure',
  durationMinutes: 60,
  priceCents: 4500,
  status: 'BOOKED',
  paid: false,
  canPay: false,
  canChange: true,
}
const notFound = { ok: false, status: 404, error: 'not_found', message: "We couldn't find that visit." }

const ctx = (id: string) => ({ params: Promise.resolve({ id }) })
const req = (method: string, body?: unknown) =>
  new Request('http://localhost:3000/api/v1/bookings/bk_kara_tomorrow', {
    method,
    headers: { authorization: 'Bearer t', 'content-type': 'application/json' },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  })
const patch = (body: unknown, id = 'bk_kara_tomorrow') => PATCH(req('PATCH', body), ctx(id))
const del = (id = 'bk_kara_tomorrow') => DELETE(req('DELETE'), ctx(id))

beforeEach(() => {
  vi.resetAllMocks()
  mockPrisma.settings.upsert.mockResolvedValue({ termsVersion: 1 } as never)
  mockAuthenticate.mockResolvedValue({ user: kara, via: 'bearer' } as never)
})

describe('PATCH /api/v1/bookings/[id]', () => {
  it('is 401 without a session, and changes nothing', async () => {
    mockAuthenticate.mockResolvedValue(null)
    expect((await patch({ date: '2026-12-06' })).status).toBe(401)
    expect(changeBooking).not.toHaveBeenCalled()
  })

  it("moves the caller's booking and answers 200 {booking}", async () => {
    vi.mocked(changeBooking).mockResolvedValue({ ok: true, booking: dto } as never)
    const res = await patch({ date: '2026-12-06' })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ booking: dto })
    expect(changeBooking).toHaveBeenCalledWith('persona_l1', 'bk_kara_tomorrow', { date: '2026-12-06' })
  })

  it('takes any of day, time and service', async () => {
    vi.mocked(changeBooking).mockResolvedValue({ ok: true, booking: dto } as never)
    await patch({ startMinute: 660, serviceId: 'svc_fullset' })
    expect(changeBooking).toHaveBeenCalledWith('persona_l1', 'bk_kara_tomorrow', { startMinute: 660, serviceId: 'svc_fullset' })
  })

  it("someone else's booking id is a 404, the same as a missing one", async () => {
    mockAuthenticate.mockResolvedValue({ user: mia, via: 'bearer' } as never)
    vi.mocked(changeBooking).mockResolvedValue(notFound as never)
    const res = await patch({ date: '2026-12-06' })
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'not_found', message: "We couldn't find that visit." })
    expect(changeBooking).toHaveBeenCalledWith('persona_l2', 'bk_kara_tomorrow', { date: '2026-12-06' })
  })

  it('passes day_taken through', async () => {
    vi.mocked(changeBooking).mockResolvedValue({ ok: false, status: 409, error: 'day_taken', message: "That day's taken." } as never)
    const res = await patch({ date: '2026-12-06' })
    expect(res.status).toBe(409)
    expect((await res.json()).error).toBe('day_taken')
  })

  it('is 400 invalid_body for an empty change or a bad field', async () => {
    for (const body of ['nope', {}, { date: 'tomorrow' }, { startMinute: '630' }, { serviceId: '' }]) {
      const res = await patch(body)
      expect(res.status).toBe(400)
      expect((await res.json()).error).toBe('invalid_body')
    }
    expect(changeBooking).not.toHaveBeenCalled()
  })
})

describe('DELETE /api/v1/bookings/[id]', () => {
  it("cancels the caller's booking and answers 200 {booking}", async () => {
    const cancelled = { ...dto, status: 'CANCELLED', canChange: false }
    vi.mocked(cancelBooking).mockResolvedValue({ ok: true, booking: cancelled } as never)
    const res = await del()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ booking: cancelled })
    expect(cancelBooking).toHaveBeenCalledWith('persona_l1', 'bk_kara_tomorrow')
  })

  it('passes same_day_change and not_found through', async () => {
    vi.mocked(cancelBooking).mockResolvedValue({
      ok: false,
      status: 409,
      error: 'same_day_change',
      message: 'Your visit is today, so please message Yoyo to change it.',
    } as never)
    expect((await del()).status).toBe(409)

    vi.mocked(cancelBooking).mockResolvedValue(notFound as never)
    expect((await del('bk_other')).status).toBe(404)
  })

  it('is 401 without a session', async () => {
    mockAuthenticate.mockResolvedValue(null)
    expect((await del()).status).toBe(401)
    expect(cancelBooking).not.toHaveBeenCalled()
  })
})
