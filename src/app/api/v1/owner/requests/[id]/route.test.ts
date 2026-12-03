import { describe, it, expect, vi, beforeEach } from 'vitest'
import { GET } from './route'
import { prisma } from '@/lib/db'
import { authenticate } from '@/lib/apiAuth'
import { now } from '@/lib/clock'
import { getOwnerRequest } from '@/lib/joinRequests'

vi.mock('@/lib/db', () => ({ prisma: { settings: { upsert: vi.fn() } } }))
vi.mock('@/lib/apiAuth', () => ({ authenticate: vi.fn() }))
vi.mock('@/lib/clock', () => ({ now: vi.fn() }))
vi.mock('@/lib/joinRequests', () => ({ getOwnerRequest: vi.fn() }))

const db = vi.mocked(prisma, true)
const mockAuthenticate = vi.mocked(authenticate)
const mockGet = vi.mocked(getOwnerRequest)

const NOW = new Date('2026-12-01T15:00:00Z')
const admitted = { status: 'ACTIVE', phoneVerifiedAt: new Date('2026-11-01T00:00:00Z'), termsVersion: 1 }
const yoyo = { id: 'persona_owner', role: 'OWNER', ...admitted }
const kara = { id: 'persona_l1', role: 'CLIENT', ...admitted }

const detail = {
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
  phone: '+15555550123',
  facts: {
    version: 1 as const,
    requesterName: 'Jamie Ortiz',
    people: [],
    confirmedCount: 1,
    namedCount: 2,
    confirmedBy: { id: 'persona_l1', name: 'Kara Lee' },
    warnings: ['no_answer' as const],
    similarNames: [],
  },
  summary: 'One of two named clients confirmed.',
  summaryIsAi: true,
}

const get = (id = 'req_jamie') =>
  GET(new Request(`http://localhost:3000/api/v1/owner/requests/${id}`, { headers: { authorization: 'Bearer t' } }), {
    params: Promise.resolve({ id }),
  })

beforeEach(() => {
  vi.resetAllMocks()
  db.settings.upsert.mockResolvedValue({ termsVersion: 1 } as never)
  mockAuthenticate.mockResolvedValue({ user: yoyo, via: 'bearer' } as never)
  vi.mocked(now).mockReturnValue(NOW)
  mockGet.mockResolvedValue(detail)
})

describe('GET /api/v1/owner/requests/[id]', () => {
  it('is 403 for a client, and reads nothing', async () => {
    mockAuthenticate.mockResolvedValue({ user: kara, via: 'bearer' } as never)
    expect((await get()).status).toBe(403)
    expect(mockGet).not.toHaveBeenCalled()
  })

  it('the card → 200 {request}, never cached', async () => {
    const res = await get()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ request: detail })
    expect(mockGet).toHaveBeenCalledWith('req_jamie', NOW)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
  })

  it('missing or FILTERED (getOwnerRequest finds nothing) → the same 404 not_found', async () => {
    mockGet.mockResolvedValue(null)
    const res = await get('req_filtered')
    expect(res.status).toBe(404)
    expect(await res.json()).toMatchObject({ error: 'not_found' })
    expect(res.headers.get('cache-control')).toBe('private, no-store')
  })
})
