import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { after } from 'next/server'
import { GET, POST } from './route'
import { prisma } from '@/lib/db'
import { authenticate } from '@/lib/apiAuth'
import { now } from '@/lib/clock'
import { notify } from '@/lib/notify'
import { hashCode } from '@/lib/codes'

vi.mock('@/lib/db', () => ({
  prisma: {
    rateLimit: { upsert: vi.fn() },
    settings: { upsert: vi.fn() },
    user: { findUnique: vi.fn() },
    blockedIdentity: { findMany: vi.fn() },
    invite: { create: vi.fn(), findMany: vi.fn() },
  },
}))
vi.mock('@/lib/apiAuth', () => ({ authenticate: vi.fn() }))
vi.mock('@/lib/clock', () => ({ now: vi.fn() }))
vi.mock('@/lib/notify', () => ({ notify: vi.fn() }))
// after() callbacks are held, so a test can see what ran before the response.
vi.mock('next/server', () => ({ after: vi.fn() }))

const db = vi.mocked(prisma, true)
const mockAuthenticate = vi.mocked(authenticate)
const mockNotify = vi.mocked(notify)
const mockAfter = vi.mocked(after)

/** Runs what the route scheduled with after(), as Next does once the response is sent. */
async function runAfter() {
  for (const [task] of mockAfter.mock.calls) await (task as () => Promise<void>)()
  mockAfter.mockClear()
}

// Every database and send call so far, in order, by model and method.
function callLog() {
  const log: string[] = []
  for (const [model, methods] of Object.entries(db)) {
    for (const [method, fn] of Object.entries(methods as Record<string, { mock?: { calls: unknown[] } }>)) {
      if (fn?.mock) for (let i = 0; i < fn.mock.calls.length; i++) log.push(`${model}.${method}`)
    }
  }
  return [...log, ...mockNotify.mock.calls.map(() => 'notify')].sort()
}

const NOW = new Date('2026-12-01T15:00:00Z')
const EXPIRES = new Date('2026-12-08T15:00:00Z')
const verified = new Date('2026-11-01T12:00:00Z')
const member = { role: 'CLIENT', status: 'ACTIVE', phoneVerifiedAt: verified, termsVersion: 1 }
const kara = { ...member, id: 'persona_l1', name: 'Kara Lee', depth: 1, phone: '+15555550101' }
const mia = { ...member, id: 'persona_l2', name: 'Mia Chen', depth: 2, phone: '+15555550102' }
const nina = { ...member, id: 'persona_newcomer', name: 'Nina', status: 'PENDING', depth: null, phone: '+15555550104' }

const req = (method: string, body?: unknown) =>
  new Request('http://localhost:3000/api/v1/invites', {
    method,
    headers: { authorization: 'Bearer t', 'content-type': 'application/json' },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  })
const post = (body: unknown) => POST(req('POST', body))
const as = (user: object) => mockAuthenticate.mockResolvedValue({ user, via: 'bearer' } as never)
const rateCount = (count: number) => db.rateLimit.upsert.mockResolvedValue({ count } as never)

let created = 0
beforeEach(() => {
  vi.resetAllMocks()
  created = 0
  process.env.LINK_BASE = 'nailspa://'
  process.env.IDENTITY_HMAC_KEY = 'test-identity-key'
  vi.mocked(now).mockReturnValue(NOW)
  db.settings.upsert.mockResolvedValue({ termsVersion: 1, inviteTtlDays: 7, timezone: 'America/New_York' } as never)
  db.user.findUnique.mockResolvedValue(null)
  db.blockedIdentity.findMany.mockResolvedValue([])
  db.invite.create.mockImplementation((async ({ data }: { data: Record<string, unknown> }) => ({
    id: `inv_${++created}`,
    usedAt: null,
    revokedAt: null,
    usedById: null,
    ...data,
  })) as never)
  mockNotify.mockResolvedValue({ status: 'sent', channels: ['sms'] })
  rateCount(1)
  as(kara)
})
afterEach(() => {
  delete process.env.LINK_BASE
  delete process.env.IDENTITY_HMAC_KEY
})

describe('POST /api/v1/invites', () => {
  it('Kara invites a friend: 201 {invite, link}, the text carries the link, only the hash is stored', async () => {
    const res = await post({ name: 'Lee Wong', phone: '+15555550107' })

    expect(res.status).toBe(201)
    const body = await res.json()
    expect(body).toEqual({
      invite: { id: 'inv_1', name: 'Lee Wong', state: 'sent', expiresAt: EXPIRES.toISOString() },
      link: expect.stringMatching(/^nailspa:\/\/i\/[A-Za-z0-9_-]{22}$/),
    })
    const code = body.link.slice('nailspa://i/'.length)
    const data = db.invite.create.mock.calls[0][0].data as Record<string, unknown>
    expect(data.codeHash).toBe(hashCode(code))
    expect(JSON.stringify(data)).not.toContain(code)
    expect(mockNotify).not.toHaveBeenCalled()
    expect(mockAfter).toHaveBeenCalledOnce()
    await runAfter()
    expect(mockNotify).toHaveBeenCalledWith({ phone: '+15555550107' }, 'invite', {
      key: 'invite:inv_1',
      data: { inviterName: 'Kara', expiresOn: '2026-12-08', code },
    })
    expect(res.headers.get('cache-control')).toBe('private, no-store')
  })

  it('email-only invites are 400 phone_required', async () => {
    const res = await post({ name: 'Lee', email: 'lee@example.com' })
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ error: 'phone_required' })
    expect(db.invite.create).not.toHaveBeenCalled()
  })

  it('a malformed number is 400 bad_phone', async () => {
    const res = await post({ name: 'Lee Wong', phone: '12345' })
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ error: 'bad_phone', message: "That doesn't look like a mobile number." })
  })

  it('a phishing payload as the name is 400 bad_name and texts nothing', async () => {
    const res = await post({ name: 'Lee. Your account is locked, verify at evil.example', phone: '+15555550107' })
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ error: 'bad_name' })
    expect(db.invite.create).not.toHaveBeenCalled()
    expect(mockNotify).not.toHaveBeenCalled()
  })

  it('level 2 (Mia) is 403 cannot_invite, whatever the body', async () => {
    as(mia)
    for (const body of [{ name: 'Lee Wong', phone: '+15555550107' }, {}]) {
      const res = await post(body)
      expect(res.status).toBe(403)
      expect(await res.json()).toEqual({ error: 'cannot_invite' })
    }
    expect(db.invite.create).not.toHaveBeenCalled()
    expect(db.rateLimit.upsert).not.toHaveBeenCalled()
  })

  it('inviting an existing client looks like any invite and sends nothing', async () => {
    const fresh = await post({ name: 'Lee Wong', phone: '+15555550107' })
    await runAfter()
    db.user.findUnique.mockResolvedValue({ status: 'ACTIVE' } as never)
    mockNotify.mockClear()
    const existing = await post({ name: 'Mia Chen', phone: '+15555550102' })
    await runAfter()

    expect(existing.status).toBe(fresh.status)
    const [a, b] = [await fresh.json(), await existing.json()]
    expect(Object.keys(b).sort()).toEqual(Object.keys(a).sort())
    expect(Object.keys(b.invite).sort()).toEqual(Object.keys(a.invite).sort())
    expect(b.invite.state).toBe('sent')
    expect(mockNotify).not.toHaveBeenCalled()
  })

  // Review of PR #106: the response must not wait on anything that depends on
  // whose number it is, or its timing would tell a member's number apart.
  it('before the response, a new number and a member, removed or blocked number cost exactly the same calls', async () => {
    const before = async (setup: () => void, phone: string) => {
      vi.clearAllMocks()
      setup()
      const res = await post({ name: 'Lee Wong', phone })
      expect(res.status).toBe(201)
      expect(mockAfter).toHaveBeenCalledOnce()
      const log = callLog()
      mockAfter.mockClear()
      return log
    }
    const fresh = await before(() => db.user.findUnique.mockResolvedValue(null), '+15555550107')
    const member = await before(() => db.user.findUnique.mockResolvedValue({ status: 'ACTIVE' } as never), '+15555550102')
    const removed = await before(() => db.user.findUnique.mockResolvedValue({ status: 'REMOVED' } as never), '+15555550105')
    const blocked = await before(
      () => db.blockedIdentity.findMany.mockResolvedValue([{ kind: 'phone', valueHmac: 'x' }] as never),
      '+15555550199'
    )
    expect(fresh).toEqual(['invite.create', 'rateLimit.upsert', 'settings.upsert', 'settings.upsert'])
    expect(member).toEqual(fresh)
    expect(removed).toEqual(fresh)
    expect(blocked).toEqual(fresh)
  })

  it('the 11th invite in a day is 429, counted per user', async () => {
    rateCount(11)
    const res = await post({ name: 'Lee Wong', phone: '+15555550107' })
    expect(res.status).toBe(429)
    expect(await res.json()).toMatchObject({ error: 'too_many_invites' })
    expect(db.rateLimit.upsert.mock.calls[0][0]).toMatchObject({
      where: { key_windowStart: { key: `invites:create:user:${kara.id}` } },
    })
    expect(db.invite.create).not.toHaveBeenCalled()
  })

  it('is 401 signed out and 403 before admission', async () => {
    mockAuthenticate.mockResolvedValue(null)
    expect((await post({ name: 'Lee Wong', phone: '+15555550107' })).status).toBe(401)
    as(nina)
    expect((await post({ name: 'Lee Wong', phone: '+15555550107' })).status).toBe(403)
    expect(db.invite.create).not.toHaveBeenCalled()
  })
})

describe('GET /api/v1/invites', () => {
  it("lists my invites with their state, and nothing else about them", async () => {
    db.invite.findMany.mockResolvedValue([
      { id: 'inv_2', codeHash: 'h2', inviterId: kara.id, inviteeName: 'Lee Wong', toPhone: '+15555550107', expiresAt: EXPIRES, usedAt: null, revokedAt: null, usedById: null, createdAt: NOW },
      { id: 'inv_1', codeHash: 'h1', inviterId: kara.id, inviteeName: 'Nina', toPhone: '+15555550104', expiresAt: EXPIRES, usedAt: NOW, revokedAt: null, usedById: 'persona_newcomer', createdAt: NOW },
    ] as never)

    const res = await GET(req('GET'))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      invites: [
        { id: 'inv_2', name: 'Lee Wong', state: 'sent', expiresAt: EXPIRES.toISOString() },
        { id: 'inv_1', name: 'Nina', state: 'joined', expiresAt: EXPIRES.toISOString() },
      ],
    })
    expect(db.invite.findMany.mock.calls[0][0]).toMatchObject({ where: { inviterId: kara.id } })
    expect(res.headers.get('cache-control')).toBe('private, no-store')
  })

  it('is 401 signed out', async () => {
    mockAuthenticate.mockResolvedValue(null)
    expect((await GET(req('GET'))).status).toBe(401)
  })
})
