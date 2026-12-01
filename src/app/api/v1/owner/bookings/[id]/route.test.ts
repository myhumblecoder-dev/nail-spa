import { describe, it, expect, vi, beforeEach } from 'vitest'
import { PATCH } from './route'
import { prisma } from '@/lib/db'
import { authenticate } from '@/lib/apiAuth'
import { ownerUpdateBooking } from '@/lib/bookingService'

vi.mock('@/lib/db', () => ({ prisma: { settings: { upsert: vi.fn() } } }))
vi.mock('@/lib/apiAuth', () => ({ authenticate: vi.fn() }))
vi.mock('@/lib/bookingService', () => ({ ownerUpdateBooking: vi.fn() }))

const db = vi.mocked(prisma, true)
const mockAuthenticate = vi.mocked(authenticate)

const admitted = { status: 'ACTIVE', phoneVerifiedAt: new Date('2026-11-01T00:00:00Z'), termsVersion: 1 }
const yoyo = { id: 'persona_owner', role: 'OWNER', ...admitted }
const mia = { id: 'persona_l2', role: 'CLIENT', ...admitted }

const dto = {
  id: 'bk_mia_last_week',
  clientId: 'persona_l2',
  clientName: 'Mia Chen',
  date: '2026-11-24',
  startMinute: 630,
  serviceName: 'Pedicure',
  durationMinutes: 60,
  priceCents: 5500,
  status: 'COMPLETED',
  paidAt: '2026-12-01T14:00:00.000Z',
}

const patch = (body: unknown, id = 'bk_mia_last_week') =>
  PATCH(
    new Request(`http://localhost:3000/api/v1/owner/bookings/${id}`, {
      method: 'PATCH',
      headers: { authorization: 'Bearer t', 'content-type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) },
  )

beforeEach(() => {
  vi.resetAllMocks()
  db.settings.upsert.mockResolvedValue({ termsVersion: 1 } as never)
  mockAuthenticate.mockResolvedValue({ user: yoyo, via: 'bearer' } as never)
})

describe('PATCH /api/v1/owner/bookings/[id]', () => {
  it('is 403 for a client and changes nothing', async () => {
    mockAuthenticate.mockResolvedValue({ user: mia, via: 'bearer' } as never)
    const res = await patch({ action: 'paid' })
    expect(res.status).toBe(403)
    expect(ownerUpdateBooking).not.toHaveBeenCalled()
  })

  it.each(['cancel', 'complete', 'no_show', 'paid', 'unpaid'])('passes %s to the booking service and answers 200 {booking}', async (action) => {
    vi.mocked(ownerUpdateBooking).mockResolvedValue({ ok: true, booking: dto } as never)
    const res = await patch({ action })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ booking: dto })
    expect(ownerUpdateBooking).toHaveBeenCalledWith('bk_mia_last_week', action)
  })

  it('400 invalid_body for an unknown action or a body that is not JSON', async () => {
    for (const body of [{ action: 'delete' }, {}, 'nope']) {
      const res = await patch(body)
      expect(res.status).toBe(400)
      expect(await res.json()).toMatchObject({ error: 'invalid_body' })
    }
    expect(ownerUpdateBooking).not.toHaveBeenCalled()
  })

  it('passes refusals through: 409 bad_transition, 404 not_found', async () => {
    vi.mocked(ownerUpdateBooking).mockResolvedValue({
      ok: false,
      status: 409,
      error: 'bad_transition',
      message: "That visit can't be marked done now.",
    } as never)
    const res = await patch({ action: 'complete' })
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'bad_transition', message: "That visit can't be marked done now." })

    vi.mocked(ownerUpdateBooking).mockResolvedValue({ ok: false, status: 404, error: 'not_found', message: "We couldn't find that visit." } as never)
    expect((await patch({ action: 'complete' }, 'nope')).status).toBe(404)
  })
})
