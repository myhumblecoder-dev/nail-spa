import { describe, it, expect, vi, beforeEach } from 'vitest'
import { GET, POST } from './route'
import { prisma } from '@/lib/db'
import { authenticate } from '@/lib/apiAuth'
import { createBooking, listBookings } from '@/lib/bookingService'

vi.mock('@/lib/db', () => ({ prisma: { settings: { upsert: vi.fn() } } }))
vi.mock('@/lib/apiAuth', () => ({ authenticate: vi.fn() }))
vi.mock('@/lib/bookingService', () => ({ createBooking: vi.fn(), listBookings: vi.fn() }))

const mockPrisma = vi.mocked(prisma, true)
const mockAuthenticate = vi.mocked(authenticate)

const kara = { id: 'persona_l1', role: 'CLIENT', status: 'ACTIVE', isDemo: false, phoneVerifiedAt: new Date('2026-11-01T00:00:00Z'), termsVersion: 1 }
const dto = {
  id: 'bk_new',
  date: '2026-12-04',
  startMinute: 630,
  serviceName: 'Gel manicure',
  durationMinutes: 60,
  priceCents: 4500,
  status: 'BOOKED',
  paid: false,
  canPay: false,
  canChange: true,
}

const post = (body: unknown, headers: Record<string, string> = { authorization: 'Bearer t' }) =>
  POST(
    new Request('http://localhost:3000/api/v1/bookings', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
  )
const get = () => GET(new Request('http://localhost:3000/api/v1/bookings', { headers: { authorization: 'Bearer t' } }))

beforeEach(() => {
  vi.resetAllMocks()
  mockPrisma.settings.upsert.mockResolvedValue({ termsVersion: 1 } as never)
  mockAuthenticate.mockResolvedValue({ user: kara, via: 'bearer' } as never)
})

describe('POST /api/v1/bookings', () => {
  it('is 401 signed_out without a session, and books nothing', async () => {
    mockAuthenticate.mockResolvedValue(null)
    expect((await post({ serviceId: 'svc_gel', date: '2026-12-04', startMinute: 630 })).status).toBe(401)
    expect(createBooking).not.toHaveBeenCalled()
  })

  it('is 403 for a member who has not accepted new terms', async () => {
    mockAuthenticate.mockResolvedValue({ user: { ...kara, termsVersion: 0 }, via: 'bearer' } as never)
    expect((await post({ serviceId: 'svc_gel', date: '2026-12-04', startMinute: 630 })).status).toBe(403)
    expect(createBooking).not.toHaveBeenCalled()
  })

  it('is 403 bad_origin for a cookie post from another site (ADR 0029)', async () => {
    mockAuthenticate.mockResolvedValue({ user: kara, via: 'cookie' } as never)
    const res = await post({ serviceId: 'svc_gel', date: '2026-12-04', startMinute: 630 }, { origin: 'https://evil.example' })
    expect(res.status).toBe(403)
    expect(createBooking).not.toHaveBeenCalled()
  })

  it('books for the caller and answers 201 {booking}', async () => {
    vi.mocked(createBooking).mockResolvedValue({ ok: true, booking: dto } as never)
    const res = await post({ serviceId: 'svc_gel', date: '2026-12-04', startMinute: 630 })

    expect(res.status).toBe(201)
    expect(await res.json()).toEqual({ booking: dto })
    expect(createBooking).toHaveBeenCalledWith('persona_l1', { serviceId: 'svc_gel', date: '2026-12-04', startMinute: 630 })
  })

  it('passes a refusal through as {error, message} with its status', async () => {
    vi.mocked(createBooking).mockResolvedValue({
      ok: false,
      status: 409,
      error: 'day_taken',
      message: 'Someone just booked that day. Pick another?',
    } as never)
    const res = await post({ serviceId: 'svc_gel', date: '2026-12-04', startMinute: 630 })
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'day_taken', message: 'Someone just booked that day. Pick another?' })
  })

  it('is 400 invalid_body with a message for a body that is not a booking', async () => {
    for (const body of [
      'not json',
      {},
      { serviceId: 'svc_gel', date: '2026-12-04' },
      { serviceId: 'svc_gel', date: '4 Dec', startMinute: 630 },
      { serviceId: 'svc_gel', date: '2026-02-30', startMinute: 630 },
      { serviceId: 'svc_gel', date: '2026-12-04', startMinute: 630.5 },
      { serviceId: '', date: '2026-12-04', startMinute: 630 },
    ]) {
      const res = await post(body)
      expect(res.status).toBe(400)
      const json = await res.json()
      expect(json.error).toBe('invalid_body')
      expect(json.message).toEqual(expect.any(String))
    }
    expect(createBooking).not.toHaveBeenCalled()
  })
})

describe('GET /api/v1/bookings', () => {
  it("lists only the caller's bookings, uncached", async () => {
    vi.mocked(listBookings).mockResolvedValue({ upcoming: [dto], past: [] } as never)
    const res = await get()
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(await res.json()).toEqual({ upcoming: [dto], past: [] })
    expect(listBookings).toHaveBeenCalledWith({ id: 'persona_l1', isDemo: false })
  })

  it('is 401 without a session', async () => {
    mockAuthenticate.mockResolvedValue(null)
    expect((await get()).status).toBe(401)
    expect(listBookings).not.toHaveBeenCalled()
  })
})
