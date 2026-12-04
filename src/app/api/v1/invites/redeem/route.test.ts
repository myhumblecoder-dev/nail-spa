import { describe, it, expect, vi, beforeEach } from 'vitest'
import { POST } from './route'
import { prisma } from '@/lib/db'
import { authenticate } from '@/lib/apiAuth'
import { now } from '@/lib/clock'
import { redeemInvite } from '@/lib/invites'
import { ME_SELECT } from '@/lib/dto'

vi.mock('@/lib/db', () => ({
  prisma: {
    settings: { upsert: vi.fn() },
    user: { findUnique: vi.fn() },
  },
}))
vi.mock('@/lib/apiAuth', () => ({ authenticate: vi.fn() }))
vi.mock('@/lib/clock', () => ({ now: vi.fn() }))
// The transaction itself is proven against Postgres in src/lib/invites.db.test.ts
// and its branches in src/lib/invites.test.ts; here, the route's mapping.
vi.mock('@/lib/invites', async (orig) => ({
  ...(await orig<typeof import('@/lib/invites')>()),
  redeemInvite: vi.fn(),
}))

const db = vi.mocked(prisma, true)
const mockAuthenticate = vi.mocked(authenticate)
const mockRedeem = vi.mocked(redeemInvite)

const NOW = new Date('2026-12-01T15:00:00Z')
const DEV = 'DEVINVITE0000000000000'
const nina = {
  id: 'persona_newcomer',
  role: 'CLIENT',
  status: 'PENDING',
  name: 'Nina',
  termsVersion: 1,
  depth: null,
  isDemo: false,
}
const meRow = (over: Record<string, unknown> = {}) => ({ ...nina, joinRequest: null, ...over })

const redeem = (body: unknown) =>
  POST(
    new Request('http://localhost:3000/api/v1/invites/redeem', {
      method: 'POST',
      headers: { authorization: 'Bearer t', 'content-type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    })
  )

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(now).mockReturnValue(NOW)
  db.settings.upsert.mockResolvedValue({ termsVersion: 1 } as never)
  mockAuthenticate.mockResolvedValue({ user: nina, via: 'bearer' } as never)
})

describe('POST /api/v1/invites/redeem', () => {
  it('Nina redeems the dev invite → 200 {stage:"active", me} (canInvite false at depth 2)', async () => {
    mockRedeem.mockResolvedValue({ kind: 'admitted' })
    db.user.findUnique.mockResolvedValue(meRow({ status: 'ACTIVE', depth: 2 }) as never)

    const res = await redeem({ code: DEV })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body).toMatchObject({ stage: 'active', me: { id: nina.id, stage: 'active', canInvite: false } })
    expect(mockRedeem).toHaveBeenCalledWith(nina, DEV, NOW, 1)
    expect(db.user.findUnique).toHaveBeenCalledWith({ where: { id: nina.id }, select: ME_SELECT })
    expect(res.headers.get('cache-control')).toBe('private, no-store')
  })

  it('an ACTIVE member gets a no-op 200 with their current stage', async () => {
    mockRedeem.mockResolvedValue({ kind: 'already_member' })
    db.user.findUnique.mockResolvedValue(meRow({ id: 'persona_l2', status: 'ACTIVE', depth: 2 }) as never)

    const res = await redeem({ code: DEV })
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ stage: 'active' })
  })

  it('every failure is one identical 403 invite_not_valid', async () => {
    mockRedeem.mockResolvedValue({ kind: 'not_valid' })
    const res = await redeem({ code: 'bogus' })
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({
      error: 'invite_not_valid',
      message: "This invite link isn't working. Ask your friend to send you a new one.",
    })
  })

  it('without the current terms: 409 needs_terms (there is no phone step, ADR 0110)', async () => {
    mockRedeem.mockResolvedValue({ kind: 'needs_terms' })
    const res = await redeem({ code: DEV })
    expect([res.status, (await res.json()).error]).toEqual([409, 'needs_terms'])
  })

  it('without a name: 409 needs_name (review of #147)', async () => {
    mockRedeem.mockResolvedValue({ kind: 'needs_name' })
    const res = await redeem({ code: DEV })
    expect([res.status, (await res.json()).error]).toEqual([409, 'needs_name'])
  })

  it('a body without a string code is 400 invalid_body', async () => {
    for (const body of [{}, { code: 7 }, 'nope']) {
      const res = await redeem(body)
      expect(res.status).toBe(400)
      expect((await res.json()).error).toBe('invalid_body')
    }
    expect(mockRedeem).not.toHaveBeenCalled()
  })

  it('is 401 signed out', async () => {
    mockAuthenticate.mockResolvedValue(null)
    expect((await redeem({ code: DEV })).status).toBe(401)
    expect(mockRedeem).not.toHaveBeenCalled()
  })
})
