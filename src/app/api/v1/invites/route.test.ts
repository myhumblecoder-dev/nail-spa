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
    invite: { create: vi.fn(), findMany: vi.fn() },
  },
}))
vi.mock('@/lib/apiAuth', () => ({ authenticate: vi.fn() }))
vi.mock('@/lib/clock', () => ({ now: vi.fn() }))
vi.mock('@/lib/notify', () => ({ notify: vi.fn() }))
// Held, so a test can tell nothing is scheduled to run after the response.
vi.mock('next/server', () => ({ after: vi.fn() }))

const db = vi.mocked(prisma, true)
const mockAuthenticate = vi.mocked(authenticate)
const mockNotify = vi.mocked(notify)
const mockAfter = vi.mocked(after)

const NOW = new Date('2026-12-01T15:00:00Z')
const EXPIRES = new Date('2026-12-08T15:00:00Z')
const member = { role: 'CLIENT', status: 'ACTIVE', termsVersion: 1 }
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
  db.invite.create.mockImplementation((async ({ data }: { data: Record<string, unknown> }) => ({
    id: `inv_${++created}`,
    usedAt: null,
    revokedAt: null,
    usedById: null,
    ...data,
  })) as never)
  rateCount(1)
  as(kara)
})
afterEach(() => {
  delete process.env.LINK_BASE
  delete process.env.IDENTITY_HMAC_KEY
})

describe('POST /api/v1/invites', () => {
  it('Kara makes a link for a friend: 201 {invite, link}, only the hash is stored, nothing is sent', async () => {
    const res = await post({ name: 'Lee Wong' })

    expect(res.status).toBe(201)
    const body = await res.json()
    expect(body).toEqual({
      invite: { id: 'inv_1', name: 'Lee Wong', state: 'sent', expiresAt: EXPIRES.toISOString() },
      link: expect.stringMatching(/^nailspa:\/\/i\/[A-Za-z0-9_-]{22}$/),
    })
    const code = body.link.slice('nailspa://i/'.length)
    const data = db.invite.create.mock.calls[0][0].data as Record<string, unknown>
    expect(data.codeHash).toBe(hashCode(code))
    expect(data.toPhone).toBe('')
    expect(JSON.stringify(data)).not.toContain(code)
    // ADR 0110: the inviter shares the link; the studio sends nothing, now or after the response.
    expect(mockNotify).not.toHaveBeenCalled()
    expect(mockAfter).not.toHaveBeenCalled()
    expect(res.headers.get('cache-control')).toBe('private, no-store')
  })

  // An app build that still sends {name, phone} (PR #140) gets the same
  // answer; the phone is never stored, looked up or texted.
  it('ignores a phone in the body, even a malformed one', async () => {
    for (const phone of ['+15555550107', '12345', 42]) {
      vi.clearAllMocks()
      const res = await post({ name: 'Lee Wong', phone })
      expect(res.status).toBe(201)
      expect(db.invite.create.mock.calls[0][0].data).toMatchObject({ toPhone: '' })
      expect(Object.values(db.invite.create.mock.calls[0][0].data as object)).not.toContain(phone)
      expect(db.user.findUnique).not.toHaveBeenCalled()
      expect(mockNotify).not.toHaveBeenCalled()
    }
  })

  it('a missing name is 400 bad_name', async () => {
    for (const body of [{}, { phone: '+15555550107' }, 'not json']) {
      const res = await post(body)
      expect(res.status).toBe(400)
      expect(await res.json()).toMatchObject({
        error: 'bad_name',
        message: "Enter your friend's name in letters, up to 60 characters.",
      })
    }
    expect(db.invite.create).not.toHaveBeenCalled()
  })

  it('a phishing payload as the name is 400 bad_name', async () => {
    const res = await post({ name: 'Lee. Your account is locked, verify at evil.example' })
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ error: 'bad_name' })
    expect(db.invite.create).not.toHaveBeenCalled()
  })

  it('level 2 (Mia) is 403 cannot_invite, whatever the body', async () => {
    as(mia)
    for (const body of [{ name: 'Lee Wong' }, {}]) {
      const res = await post(body)
      expect(res.status).toBe(403)
      expect(await res.json()).toEqual({ error: 'cannot_invite' })
    }
    expect(db.invite.create).not.toHaveBeenCalled()
    expect(db.rateLimit.upsert).not.toHaveBeenCalled()
  })

  it('the 11th invite in a day is 429, counted per user', async () => {
    rateCount(11)
    const res = await post({ name: 'Lee Wong' })
    expect(res.status).toBe(429)
    expect(await res.json()).toMatchObject({ error: 'too_many_invites' })
    expect(db.rateLimit.upsert.mock.calls[0][0]).toMatchObject({
      where: { key_windowStart: { key: `invites:create:user:${kara.id}` } },
    })
    expect(db.invite.create).not.toHaveBeenCalled()
  })

  it('is 401 signed out and 403 before admission', async () => {
    mockAuthenticate.mockResolvedValue(null)
    expect((await post({ name: 'Lee Wong' })).status).toBe(401)
    as(nina)
    expect((await post({ name: 'Lee Wong' })).status).toBe(403)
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
      inviteTtlDays: 7,
    })
    expect(db.invite.findMany.mock.calls[0][0]).toMatchObject({ where: { inviterId: kara.id } })
    expect(res.headers.get('cache-control')).toBe('private, no-store')
  })

  // The Invite tab shows "expires in {inviteTtlDays} days" before the first
  // link exists, so it reads the studio setting here rather than working it
  // out from the phone's clock (ux-design §4.1a).
  it('carries the studio inviteTtlDays, and follows the setting when Yoyo changes it', async () => {
    db.invite.findMany.mockResolvedValue([])
    db.settings.upsert.mockResolvedValue({
      termsVersion: 1,
      inviteTtlDays: 14,
      timezone: 'America/New_York',
      secretPhrase: 'blue heron',
      address: '1 Studio Lane',
    } as never)

    const res = await GET(req('GET'))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body).toEqual({ invites: [], inviteTtlDays: 14 })
    // Only the one setting: the row's owner-only fields never ride along.
    expect(JSON.stringify(body)).not.toMatch(/blue heron|Studio Lane/)
  })

  it('gives the setting to a level-2 member too: harmless, it is not owner-only', async () => {
    as(mia)
    db.invite.findMany.mockResolvedValue([])
    const res = await GET(req('GET'))
    expect(await res.json()).toEqual({ invites: [], inviteTtlDays: 7 })
  })

  it('is 401 signed out', async () => {
    mockAuthenticate.mockResolvedValue(null)
    expect((await GET(req('GET'))).status).toBe(401)
  })
})
