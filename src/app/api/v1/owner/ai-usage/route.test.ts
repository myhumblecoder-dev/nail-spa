import { describe, it, expect, vi, beforeEach } from 'vitest'
import { GET } from './route'
import { prisma } from '@/lib/db'
import { authenticate } from '@/lib/apiAuth'
import { ceilingUsd, monthUsage } from '@/lib/ai'
import { now } from '@/lib/clock'

vi.mock('@/lib/db', () => ({ prisma: { settings: { upsert: vi.fn() } } }))
vi.mock('@/lib/apiAuth', () => ({ authenticate: vi.fn() }))
vi.mock('@/lib/ai', () => ({ monthUsage: vi.fn(), ceilingUsd: vi.fn() }))
vi.mock('@/lib/clock', () => ({ now: vi.fn() }))

const db = vi.mocked(prisma, true)
const mockAuthenticate = vi.mocked(authenticate)

const NOW = new Date('2026-12-02T15:00:00Z')
const admitted = { status: 'ACTIVE', phoneVerifiedAt: new Date('2026-11-01T00:00:00Z'), termsVersion: 1 }
const yoyo = { id: 'persona_owner', role: 'OWNER', ...admitted }
const kara = { id: 'persona_l1', role: 'CLIENT', ...admitted }

const get = () => GET(new Request('http://localhost:3000/api/v1/owner/ai-usage', { headers: { authorization: 'Bearer t' } }))

beforeEach(() => {
  vi.resetAllMocks()
  db.settings.upsert.mockResolvedValue({ termsVersion: 1 } as never)
  mockAuthenticate.mockResolvedValue({ user: yoyo, via: 'bearer' } as never)
  vi.mocked(now).mockReturnValue(NOW)
  vi.mocked(monthUsage).mockResolvedValue({ usd: 0.012345678, calls: 7 })
  vi.mocked(ceilingUsd).mockReturnValue(5)
})

describe('GET /api/v1/owner/ai-usage', () => {
  it('is 403 for a client: spend is owner-only', async () => {
    mockAuthenticate.mockResolvedValue({ user: kara, via: 'bearer' } as never)
    expect((await get()).status).toBe(403)
    expect(monthUsage).not.toHaveBeenCalled()
  })

  it('is 401 signed out', async () => {
    mockAuthenticate.mockResolvedValue(null as never)
    expect((await get()).status).toBe(401)
    expect(monthUsage).not.toHaveBeenCalled()
  })

  it('answers {monthToDateUsd, ceilingUsd, calls} for this studio month, never cached', async () => {
    const res = await get()
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(monthUsage).toHaveBeenCalledWith(NOW)
    // Rounded to a hundredth of a cent: real spend is cents a month.
    expect(await res.json()).toEqual({ monthToDateUsd: 0.0123, ceilingUsd: 5, calls: 7 })
  })
})
