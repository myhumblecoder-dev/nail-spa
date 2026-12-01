import { describe, it, expect, vi, beforeEach } from 'vitest'
import { POST } from './route'
import { prisma } from '@/lib/db'
import { now } from '@/lib/clock'
import { hashCode } from '@/lib/codes'

vi.mock('@/lib/db', () => ({
  prisma: {
    rateLimit: { upsert: vi.fn() },
    invite: { findUnique: vi.fn() },
  },
}))
vi.mock('@/lib/clock', () => ({ now: vi.fn() }))

const db = vi.mocked(prisma, true)

const NOW = new Date('2026-12-01T15:00:00Z')
const DAY = 24 * 60 * 60 * 1000
const DEV = 'DEVINVITE0000000000000'

const row = (over: Record<string, unknown> = {}, inviter: Record<string, unknown> = {}) => ({
  expiresAt: new Date(NOW.getTime() + 6 * DAY),
  usedAt: null,
  revokedAt: null,
  inviter: { status: 'ACTIVE', name: 'Kara Lee', ...inviter },
  ...over,
})

const preview = (body: unknown, ip = '203.0.113.9') =>
  POST(
    new Request('http://localhost:3000/api/v1/invites/preview', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    })
  )

// Status, headers and body exactly as sent.
async function wire(res: Response) {
  return { status: res.status, headers: [...res.headers.entries()], body: await res.text() }
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(now).mockReturnValue(NOW)
  db.rateLimit.upsert.mockResolvedValue({ count: 1 } as never)
})

describe('POST /api/v1/invites/preview', () => {
  it('a usable code: 200 {valid:true, inviterFirstName} and no other field, looked up by hash', async () => {
    db.invite.findUnique.mockResolvedValue(row() as never)
    const res = await preview({ code: DEV })
    expect(res.status).toBe(200)
    expect(await res.text()).toBe('{"valid":true,"inviterFirstName":"Kara"}')
    expect(db.invite.findUnique.mock.calls[0][0]).toMatchObject({ where: { codeHash: hashCode(DEV) } })
    expect(res.headers.get('cache-control')).toBe('private, no-store')
  })

  it('bogus, expired, used, revoked and removed-inviter codes are byte-identical {valid:false}', async () => {
    const cases = [
      null,
      row({ expiresAt: new Date(NOW.getTime() - 3 * DAY) }),
      row({ usedAt: NOW }),
      row({ revokedAt: NOW }),
      row({}, { status: 'REMOVED' }),
    ]
    const seen = []
    for (const r of cases) {
      db.invite.findUnique.mockResolvedValue(r as never)
      seen.push(await wire(await preview({ code: r ? DEV : 'bogus' })))
    }
    expect(seen[0]).toEqual({ status: 200, headers: expect.any(Array), body: '{"valid":false}' })
    for (const s of seen) expect(s).toEqual(seen[0])
  })

  it('needs no sign-in', async () => {
    db.invite.findUnique.mockResolvedValue(row() as never)
    expect((await preview({ code: DEV })).status).toBe(200)
  })

  it('a body without a string code is 400 invalid_body', async () => {
    for (const body of [{}, { code: 42 }, 'not json']) {
      const res = await preview(body)
      expect(res.status).toBe(400)
      expect(await res.json()).toMatchObject({ error: 'invalid_body' })
    }
    expect(db.invite.findUnique).not.toHaveBeenCalled()
  })

  it('over 30 an hour from one IP is 429, before any lookup', async () => {
    db.rateLimit.upsert.mockResolvedValue({ count: 31 } as never)
    const res = await preview({ code: DEV })
    expect(res.status).toBe(429)
    expect(await res.json()).toMatchObject({ error: 'too_many_requests' })
    expect(db.rateLimit.upsert.mock.calls[0][0]).toMatchObject({
      where: { key_windowStart: { key: 'invite-preview:ip:203.0.113.9' } },
    })
    expect(db.invite.findUnique).not.toHaveBeenCalled()
  })
})
