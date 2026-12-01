import { describe, it, expect, vi, beforeEach } from 'vitest'
import { PATCH } from './route'
import { prisma } from '@/lib/db'
import { authenticate } from '@/lib/apiAuth'

vi.mock('@/lib/db', () => ({
  prisma: {
    $transaction: vi.fn(),
    $queryRaw: vi.fn(),
    settings: { upsert: vi.fn(), findUniqueOrThrow: vi.fn() },
    service: { findUnique: vi.fn(), update: vi.fn() },
    booking: { update: vi.fn(), updateMany: vi.fn() },
  },
}))
vi.mock('@/lib/apiAuth', () => ({ authenticate: vi.fn() }))

const mockPrisma = vi.mocked(prisma, true)
const mockAuthenticate = vi.mocked(authenticate)

const verified = new Date('2026-11-01T00:00:00Z')
const yoyo = { id: 'persona_owner', role: 'OWNER', status: 'ACTIVE', phoneVerifiedAt: verified, termsVersion: 1 }
const kara = { ...yoyo, id: 'persona_l1', role: 'CLIENT' }
const gel = { id: 'svc_gel', name: 'Gel manicure', priceCents: 4500, durationMinutes: 60, active: true, sortOrder: 0 }

const ctx = (id: string) => ({ params: Promise.resolve({ id }) })
const patch = (body: unknown, id = 'svc_gel') =>
  PATCH(
    new Request(`http://localhost:3000/api/v1/owner/services/${id}`, {
      method: 'PATCH',
      headers: { authorization: 'Bearer t', 'content-type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
    ctx(id),
  )

beforeEach(() => {
  vi.resetAllMocks()
  const row = { termsVersion: 1, dayStartMinute: 540, dayEndMinute: 840 }
  mockPrisma.settings.upsert.mockResolvedValue(row as never)
  mockPrisma.settings.findUniqueOrThrow.mockResolvedValue(row as never)
  mockPrisma.$transaction.mockImplementation(((fn: (t: typeof prisma) => unknown) => fn(prisma)) as never)
  mockPrisma.service.findUnique.mockResolvedValue(gel as never)
  mockAuthenticate.mockResolvedValue({ user: yoyo, via: 'bearer' } as never)
})

describe('PATCH /api/v1/owner/services/[id]', () => {
  it('is 401 signed out and 403 for a client, and changes nothing', async () => {
    mockAuthenticate.mockResolvedValue(null)
    expect((await patch({ priceCents: 1 })).status).toBe(401)
    mockAuthenticate.mockResolvedValue({ user: kara, via: 'bearer' } as never)
    expect((await patch({ priceCents: 1 })).status).toBe(403)
    expect(mockPrisma.service.update).not.toHaveBeenCalled()
  })

  it('Scenario: Editing a price does not rewrite history: only the service row is written', async () => {
    mockPrisma.service.update.mockResolvedValue({ ...gel, priceCents: 5000 } as never)
    const res = await patch({ priceCents: 5000 })
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(await res.json()).toEqual({ service: { ...gel, priceCents: 5000 } })
    expect(mockPrisma.service.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'svc_gel' }, data: { priceCents: 5000 } }),
    )
    expect(mockPrisma.booking.update).not.toHaveBeenCalled()
    expect(mockPrisma.booking.updateMany).not.toHaveBeenCalled()
  })

  it('deactivates rather than deletes', async () => {
    mockPrisma.service.update.mockResolvedValue({ ...gel, active: false } as never)
    const res = await patch({ active: false })
    expect(res.status).toBe(200)
    expect((await res.json()).service.active).toBe(false)
  })

  it('is 404 not_found for an unknown id', async () => {
    mockPrisma.service.findUnique.mockResolvedValue(null)
    const res = await patch({ priceCents: 1 }, 'svc_nope')
    expect(res.status).toBe(404)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect((await res.json()).error).toBe('not_found')
  })

  it.each([
    ['a zero duration', { durationMinutes: 0 }],
    ['a duration longer than the day', { durationMinutes: 315 }],
    ['an empty body', {}],
    ['not JSON', '{oops'],
  ])('refuses %s with 400 invalid_service', async (_name, body) => {
    const res = await patch(body)
    expect(res.status).toBe(400)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect((await res.json()).error).toBe('invalid_service')
    expect(mockPrisma.service.update).not.toHaveBeenCalled()
  })
})
