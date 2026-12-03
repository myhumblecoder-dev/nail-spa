import { describe, it, expect, vi, beforeEach } from 'vitest'
import { POST } from './route'
import { prisma } from '@/lib/db'
import { authenticate } from '@/lib/apiAuth'
import { now } from '@/lib/clock'
import { decideRequest } from '@/lib/joinRequests'

vi.mock('@/lib/db', () => ({ prisma: { settings: { upsert: vi.fn() } } }))
vi.mock('@/lib/apiAuth', () => ({ authenticate: vi.fn() }))
vi.mock('@/lib/clock', () => ({ now: vi.fn() }))
vi.mock('@/lib/joinRequests', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/joinRequests')>()),
  decideRequest: vi.fn(),
}))

const db = vi.mocked(prisma, true)
const mockAuthenticate = vi.mocked(authenticate)
const mockDecide = vi.mocked(decideRequest)

const NOW = new Date('2026-12-01T15:00:00Z')
const admitted = { status: 'ACTIVE', phoneVerifiedAt: new Date('2026-11-01T00:00:00Z'), termsVersion: 1 }
const yoyo = { id: 'persona_owner', role: 'OWNER', ...admitted }
const kara = { id: 'persona_l1', role: 'CLIENT', ...admitted }

const approved = { id: 'req_jamie', status: 'APPROVED' as const, decidedAt: NOW.toISOString() }

const post = (body: unknown, id = 'req_jamie') =>
  POST(
    new Request(`http://localhost:3000/api/v1/owner/requests/${id}/decision`, {
      method: 'POST',
      headers: { authorization: 'Bearer t', 'content-type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) },
  )

beforeEach(() => {
  vi.resetAllMocks()
  db.settings.upsert.mockResolvedValue({ termsVersion: 1 } as never)
  mockAuthenticate.mockResolvedValue({ user: yoyo, via: 'bearer' } as never)
  vi.mocked(now).mockReturnValue(NOW)
  mockDecide.mockResolvedValue({ ok: true, request: approved } as never)
})

describe('POST /api/v1/owner/requests/[id]/decision', () => {
  it('is 403 for a client: the decision is the owner’s only', async () => {
    mockAuthenticate.mockResolvedValue({ user: kara, via: 'bearer' } as never)
    expect((await post({ decision: 'approve' })).status).toBe(403)
    expect(mockDecide).not.toHaveBeenCalled()
  })

  it.each(['approve', 'decline'] as const)('%s → 200 {request}', async (decision) => {
    const res = await post({ decision })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ request: approved })
    expect(mockDecide).toHaveBeenCalledWith('req_jamie', decision, NOW)
  })

  it.each([
    ['an unknown key (no block option)', { decision: 'decline', block: true }],
    ['an unknown decision', { decision: 'maybe' }],
    ['no decision', {}],
    ['not JSON', 'approve'],
  ])('%s → 400 invalid_body, nothing decided', async (_label, body) => {
    const res = await post(body)
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ error: 'invalid_body' })
    expect(mockDecide).not.toHaveBeenCalled()
  })

  it.each([
    [404, 'not_found'],
    [409, 'not_ready'],
    [409, 'already_decided'],
    [409, 'requester_unavailable'],
  ] as const)('a refusal passes through: %i %s', async (status, error) => {
    mockDecide.mockResolvedValue({ ok: false, status, error, message: 'Words.' } as never)
    const res = await post({ decision: 'approve' })
    expect(res.status).toBe(status)
    expect(await res.json()).toEqual({ error, message: 'Words.' })
  })
})
