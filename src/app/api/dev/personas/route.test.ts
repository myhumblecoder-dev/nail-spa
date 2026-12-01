import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { GET } from './route'
import { prisma } from '@/lib/db'
import { ME_SELECT } from '@/lib/dto'

vi.mock('@/lib/db', () => ({
  prisma: { user: { findMany: vi.fn() }, settings: { upsert: vi.fn() } },
}))

const mockPrisma = vi.mocked(prisma, true)
const verified = new Date('2026-11-01T12:00:00Z')
const row = (id: string, name: string | null, over: object = {}) => ({
  id,
  name,
  role: 'CLIENT',
  status: 'ACTIVE',
  phone: '+15555550199',
  phoneVerifiedAt: verified,
  termsVersion: 1,
  depth: 1,
  isDemo: false,
  joinRequest: null,
  ...over,
})

const get = () => GET(new Request('http://localhost:3000/api/dev/personas'))

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv('NODE_ENV', 'development')
  vi.stubEnv('DEV_AUTH', '1')
  mockPrisma.settings.upsert.mockResolvedValue({ termsVersion: 1 } as never)
})

afterEach(() => vi.unstubAllEnvs())

describe('GET /api/dev/personas', () => {
  it('lists only persona_ users, as {id, name, stage}, owner first in the seed order', async () => {
    mockPrisma.user.findMany.mockResolvedValue([
      row('persona_newcomer', 'Nina', { status: 'PENDING', phone: null, phoneVerifiedAt: null, termsVersion: null }),
      row('persona_removed', 'Rae', { status: 'REMOVED' }),
      row('persona_owner', 'Yoyo', { role: 'OWNER', depth: 0 }),
      row('persona_l1', 'Kara Lee'),
    ] as never)

    const res = await get()
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toEqual([
      { id: 'persona_owner', name: 'Yoyo', stage: 'active' },
      { id: 'persona_l1', name: 'Kara Lee', stage: 'active' },
      { id: 'persona_newcomer', name: 'Nina', stage: 'needs_phone' },
      { id: 'persona_removed', name: 'Rae', stage: 'removed' },
    ])
    expect(mockPrisma.user.findMany).toHaveBeenCalledWith({
      where: { id: { startsWith: 'persona_' } },
      select: ME_SELECT,
    })
  })

  it('is 404 in production even with DEV_AUTH=1', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    expect((await get()).status).toBe(404)
    expect(mockPrisma.user.findMany).not.toHaveBeenCalled()
  })

  it('is 404 in development without DEV_AUTH=1', async () => {
    vi.stubEnv('DEV_AUTH', '')
    expect((await get()).status).toBe(404)
  })
})
