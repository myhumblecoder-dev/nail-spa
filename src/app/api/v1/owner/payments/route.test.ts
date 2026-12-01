import { describe, it, expect, vi, beforeEach } from 'vitest'
import { GET } from './route'
import { prisma } from '@/lib/db'
import { authenticate } from '@/lib/apiAuth'

vi.mock('@/lib/db', () => ({ prisma: { settings: { upsert: vi.fn() }, booking: { findMany: vi.fn() } } }))
vi.mock('@/lib/apiAuth', () => ({ authenticate: vi.fn() }))

const mockPrisma = vi.mocked(prisma, true)
const mockAuthenticate = vi.mocked(authenticate)

const verified = new Date('2026-11-01T00:00:00Z')
const yoyo = { id: 'persona_owner', role: 'OWNER', status: 'ACTIVE', phoneVerifiedAt: verified, termsVersion: 1 }
const kara = { ...yoyo, id: 'persona_l1', role: 'CLIENT' }

const get = (query: string) =>
  GET(new Request(`http://localhost:3000/api/v1/owner/payments${query}`, { headers: { authorization: 'Bearer t' } }))

beforeEach(() => {
  vi.resetAllMocks()
  mockPrisma.settings.upsert.mockResolvedValue({ termsVersion: 1 } as never)
  mockAuthenticate.mockResolvedValue({ user: yoyo, via: 'bearer' } as never)
})

describe('GET /api/v1/owner/payments', () => {
  it('is 401 signed out and 403 for a client', async () => {
    mockAuthenticate.mockResolvedValue(null)
    expect((await get('?from=2026-11-01&to=2026-11-30')).status).toBe(401)
    mockAuthenticate.mockResolvedValue({ user: kara, via: 'bearer' } as never)
    expect((await get('?from=2026-11-01&to=2026-11-30')).status).toBe(403)
    expect(mockPrisma.booking.findMany).not.toHaveBeenCalled()
  })

  it('lists completed visits with paidAt and totals, never cached', async () => {
    mockPrisma.booking.findMany.mockResolvedValue([
      {
        id: 'bk_1',
        date: '2026-11-03',
        startMinute: 600,
        serviceName: 'Gel manicure',
        priceCents: 4500,
        paidAt: new Date('2026-11-03T16:00:00Z'),
        client: { id: 'persona_l1', name: 'Kara Lee' },
      },
    ] as never)
    const res = await get('?from=2026-11-01&to=2026-11-30')
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    const body = await res.json()
    expect(body.payments[0]).toMatchObject({ id: 'bk_1', paid: true, paidAt: '2026-11-03T16:00:00.000Z', clientName: 'Kara Lee' })
    expect(body.totals).toEqual({ count: 1, totalCents: 4500, paidCount: 1, paidCents: 4500, unpaidCount: 0, unpaidCents: 0 })
  })

  it.each([[''], ['?from=2026-11-01'], ['?from=2026-11-30&to=2026-11-01'], ['?from=2026-13-01&to=2026-13-02']])(
    'is 400 invalid_range for %s',
    async (query) => {
      const res = await get(query)
      expect(res.status).toBe(400)
      expect((await res.json()).error).toBe('invalid_range')
      expect(mockPrisma.booking.findMany).not.toHaveBeenCalled()
    },
  )
})
