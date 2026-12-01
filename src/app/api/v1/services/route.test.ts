import { describe, it, expect, vi, beforeEach } from 'vitest'
import { GET } from './route'
import { prisma } from '@/lib/db'
import { authenticate } from '@/lib/apiAuth'
import { SERVICE_SELECT } from '@/lib/dto'

vi.mock('@/lib/db', () => ({ prisma: { settings: { upsert: vi.fn() }, service: { findMany: vi.fn() } } }))
vi.mock('@/lib/apiAuth', () => ({ authenticate: vi.fn() }))

const mockPrisma = vi.mocked(prisma, true)
const mockAuthenticate = vi.mocked(authenticate)

const member = { id: 'persona_l2', role: 'CLIENT', status: 'ACTIVE', phoneVerifiedAt: new Date('2026-11-01T00:00:00Z'), termsVersion: 1 }

const get = () => GET(new Request('http://localhost:3000/api/v1/services', { headers: { authorization: 'Bearer t' } }))

beforeEach(() => {
  vi.resetAllMocks()
  mockPrisma.settings.upsert.mockResolvedValue({ termsVersion: 1 } as never)
})

describe('GET /api/v1/services', () => {
  it('is 401 signed_out without a session', async () => {
    mockAuthenticate.mockResolvedValue(null)
    expect((await get()).status).toBe(401)
    expect(mockPrisma.service.findMany).not.toHaveBeenCalled()
  })

  it('is 403 for a removed member', async () => {
    mockAuthenticate.mockResolvedValue({ user: { ...member, status: 'REMOVED' }, via: 'bearer' } as never)
    expect((await get()).status).toBe(403)
  })

  it('lists the active menu in its order, through the DTO select', async () => {
    mockAuthenticate.mockResolvedValue({ user: member, via: 'bearer' } as never)
    mockPrisma.service.findMany.mockResolvedValue([
      { id: 'svc_gel', name: 'Gel manicure', priceCents: 4500, durationMinutes: 60, active: true, sortOrder: 0 },
      { id: 'svc_fullset', name: 'Gel full set', priceCents: 7500, durationMinutes: 90, active: true, sortOrder: 3 },
    ] as never)

    const res = await get()
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toEqual({
      services: [
        { id: 'svc_gel', name: 'Gel manicure', priceCents: 4500, durationMinutes: 60 },
        { id: 'svc_fullset', name: 'Gel full set', priceCents: 7500, durationMinutes: 90 },
      ],
    })
    expect(mockPrisma.service.findMany).toHaveBeenCalledWith({
      where: { active: true },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      select: SERVICE_SELECT,
    })
  })
})
