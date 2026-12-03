import { describe, it, expect, vi, beforeEach } from 'vitest'
import { GET } from './route'
import { prisma } from '@/lib/db'
import { authenticate } from '@/lib/apiAuth'
import { now } from '@/lib/clock'
import { listOwnerRequests } from '@/lib/joinRequests'

vi.mock('@/lib/db', () => ({ prisma: { settings: { upsert: vi.fn() } } }))
vi.mock('@/lib/apiAuth', () => ({ authenticate: vi.fn() }))
vi.mock('@/lib/clock', () => ({ now: vi.fn() }))
vi.mock('@/lib/joinRequests', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/joinRequests')>()),
  listOwnerRequests: vi.fn(),
}))

const db = vi.mocked(prisma, true)
const mockAuthenticate = vi.mocked(authenticate)
const mockList = vi.mocked(listOwnerRequests)

const NOW = new Date('2026-12-01T15:00:00Z')
const admitted = { status: 'ACTIVE', phoneVerifiedAt: new Date('2026-11-01T00:00:00Z'), termsVersion: 1 }
const yoyo = { id: 'persona_owner', role: 'OWNER', ...admitted }
const kara = { id: 'persona_l1', role: 'CLIENT', ...admitted }

const card = {
  id: 'req_jamie',
  name: 'Jamie Ortiz',
  phoneMasked: '•••-•••-0123',
  createdAt: '2026-11-28T15:00:00.000Z',
  deadlineAt: '2026-11-30T15:00:00.000Z',
  decidedAt: null,
  status: 'WITH_OWNER' as const,
  confirmedCount: 1,
  namedCount: 2,
  warningsCount: 1,
}

const get = (query = '') =>
  GET(new Request(`http://localhost:3000/api/v1/owner/requests${query}`, { headers: { authorization: 'Bearer t' } }))

beforeEach(() => {
  vi.resetAllMocks()
  db.settings.upsert.mockResolvedValue({ termsVersion: 1 } as never)
  mockAuthenticate.mockResolvedValue({ user: yoyo, via: 'bearer' } as never)
  vi.mocked(now).mockReturnValue(NOW)
  mockList.mockResolvedValue([card])
})

describe('GET /api/v1/owner/requests', () => {
  it('is 403 for a client (Kara), and lists nothing', async () => {
    mockAuthenticate.mockResolvedValue({ user: kara, via: 'bearer' } as never)
    const res = await get()
    expect(res.status).toBe(403)
    expect(mockList).not.toHaveBeenCalled()
  })

  it('is 401 signed out', async () => {
    mockAuthenticate.mockResolvedValue(null as never)
    expect((await get()).status).toBe(401)
  })

  it('defaults to the cards with Yoyo → 200 {requests}, never cached', async () => {
    const res = await get()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ requests: [card] })
    expect(mockList).toHaveBeenCalledWith('with_owner', NOW)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
  })

  it.each(['with_owner', 'decided', 'confirming'])('?status=%s', async (status) => {
    expect((await get(`?status=${status}`)).status).toBe(200)
    expect(mockList).toHaveBeenCalledWith(status, NOW)
  })

  it.each(['filtered', 'declined', 'WITH_OWNER'])('?status=%s → 400 invalid_status', async (status) => {
    const res = await get(`?status=${status}`)
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ error: 'invalid_status' })
    expect(mockList).not.toHaveBeenCalled()
  })
})
