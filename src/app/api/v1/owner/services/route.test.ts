import { describe, it, expect, vi, beforeEach } from 'vitest'
import { GET, POST } from './route'
import { prisma } from '@/lib/db'
import { authenticate } from '@/lib/apiAuth'

vi.mock('@/lib/db', () => ({
  prisma: {
    $transaction: vi.fn(),
    $queryRaw: vi.fn(),
    settings: { upsert: vi.fn(), findUniqueOrThrow: vi.fn() },
    service: { findMany: vi.fn(), aggregate: vi.fn(), create: vi.fn() },
  },
}))
vi.mock('@/lib/apiAuth', () => ({ authenticate: vi.fn() }))

const mockPrisma = vi.mocked(prisma, true)
const mockAuthenticate = vi.mocked(authenticate)

const verified = new Date('2026-11-01T00:00:00Z')
const yoyo = { id: 'persona_owner', role: 'OWNER', status: 'ACTIVE', phoneVerifiedAt: verified, termsVersion: 1 }
const kara = { ...yoyo, id: 'persona_l1', role: 'CLIENT' }
const gel = { id: 'svc_gel', name: 'Gel manicure', priceCents: 4500, durationMinutes: 60, active: true, sortOrder: 0 }
const old = { id: 'svc_old', name: 'Old thing', priceCents: 1000, durationMinutes: 30, active: false, sortOrder: 5 }

const req = (method: string, body?: unknown) =>
  new Request('http://localhost:3000/api/v1/owner/services', {
    method,
    headers: { authorization: 'Bearer t', 'content-type': 'application/json' },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  })

beforeEach(() => {
  vi.resetAllMocks()
  const row = { termsVersion: 1, dayStartMinute: 540, dayEndMinute: 840 }
  mockPrisma.settings.upsert.mockResolvedValue(row as never)
  mockPrisma.settings.findUniqueOrThrow.mockResolvedValue(row as never)
  mockPrisma.$transaction.mockImplementation(((fn: (t: typeof prisma) => unknown) => fn(prisma)) as never)
  mockAuthenticate.mockResolvedValue({ user: yoyo, via: 'bearer' } as never)
})

describe('owner services: who may', () => {
  it.each([
    ['GET', () => GET(req('GET'))],
    ['POST', () => POST(req('POST', { name: 'Nail art', priceCents: 1500, durationMinutes: 30 }))],
  ])('%s is 401 signed out and 403 for a client', async (_m, call) => {
    mockAuthenticate.mockResolvedValue(null)
    expect((await call()).status).toBe(401)
    mockAuthenticate.mockResolvedValue({ user: kara, via: 'bearer' } as never)
    expect((await call()).status).toBe(403)
    expect(mockPrisma.service.findMany).not.toHaveBeenCalled()
    expect(mockPrisma.service.create).not.toHaveBeenCalled()
  })
})

describe('GET /api/v1/owner/services', () => {
  it('lists the whole menu, inactive items too, with active and sortOrder', async () => {
    mockPrisma.service.findMany.mockResolvedValue([gel, old] as never)
    const res = await GET(req('GET'))
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(await res.json()).toEqual({ services: [gel, old] })
  })
})

describe('POST /api/v1/owner/services', () => {
  it('adds a service at the end of the menu: 201 {service}', async () => {
    mockPrisma.service.aggregate.mockResolvedValue({ _max: { sortOrder: 5 } } as never)
    const created = { id: 'svc_new', name: 'Nail art', priceCents: 1500, durationMinutes: 30, active: true, sortOrder: 6 }
    mockPrisma.service.create.mockResolvedValue(created as never)

    const res = await POST(req('POST', { name: 'Nail art', priceCents: 1500, durationMinutes: 30 }))
    expect(res.status).toBe(201)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(await res.json()).toEqual({ service: created })
  })

  it.each([
    ['a zero duration', { name: 'A', priceCents: 100, durationMinutes: 0 }],
    ['a negative price', { name: 'A', priceCents: -100, durationMinutes: 30 }],
    ['a service longer than the day', { name: 'A', priceCents: 100, durationMinutes: 330 }],
    ['not JSON', '{oops'],
  ])('refuses %s with 400 invalid_service', async (_name, body) => {
    const res = await POST(req('POST', body))
    expect(res.status).toBe(400)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    const json = await res.json()
    expect(json.error).toBe('invalid_service')
    expect(typeof json.message).toBe('string')
    expect(mockPrisma.service.create).not.toHaveBeenCalled()
  })
})
