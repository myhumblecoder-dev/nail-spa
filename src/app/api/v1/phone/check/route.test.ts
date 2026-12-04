import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { POST } from './route'
import { prisma } from '@/lib/db'
import { authenticate, sessionCookie } from '@/lib/apiAuth'
import { now } from '@/lib/clock'
import { getProviders } from '@/lib/providers'
import { claimVerifiedPhone } from '@/lib/accountLink'
import { identityHmac } from '@/lib/blocklist'
import { ME_SELECT } from '@/lib/dto'

vi.mock('@/lib/db', () => ({
  prisma: {
    rateLimit: { upsert: vi.fn() },
    user: { findUnique: vi.fn() },
    settings: { upsert: vi.fn() },
  },
}))
vi.mock('@/lib/apiAuth', () => ({ authenticate: vi.fn(), sessionCookie: vi.fn() }))
vi.mock('@/lib/clock', () => ({ now: vi.fn() }))
vi.mock('@/lib/providers', () => ({ getProviders: vi.fn() }))
// The writes (linking, bootstrap, removal) are proven against Postgres in
// src/lib/accountLink.db.test.ts; here the route's mapping of each outcome.
vi.mock('@/lib/accountLink', () => ({ claimVerifiedPhone: vi.fn() }))

const mockPrisma = vi.mocked(prisma, true)
const mockAuthenticate = vi.mocked(authenticate)
const mockClaim = vi.mocked(claimVerifiedPhone)
const checkVerification = vi.fn()

const APP_URL = 'http://localhost:3000'
const NOW = new Date('2026-12-01T15:00:00Z')
const EXPIRES = new Date('2026-12-31T15:00:00Z')

const nina = { id: 'persona_newcomer', status: 'PENDING', role: 'CLIENT', name: 'Nina', phone: null, phoneVerifiedAt: null }

const meRow = (over: Record<string, unknown> = {}) => ({
  id: 'persona_newcomer',
  name: 'Nina Park',
  role: 'CLIENT',
  status: 'PENDING',
  phone: '+15555550104',
  phoneVerifiedAt: NOW,
  termsVersion: null,
  depth: null,
  isDemo: false,
  joinRequest: null,
  ...over,
})
const karaRow = meRow({ id: 'persona_l1', name: 'Kara Lee', status: 'ACTIVE', phone: '+15555550101', termsVersion: 1, depth: 1 })

const good = { phone: '+15555550104', code: '000000', name: '  Nina   Park ' }

const post = (body: unknown, headers: Record<string, string> = { authorization: 'Bearer t' }) =>
  POST(
    new Request(`${APP_URL}/api/v1/phone/check`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.9', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    })
  )

let counts: Map<string, number>
function rateLimitTable(over: string[] = []) {
  counts = new Map()
  mockPrisma.rateLimit.upsert.mockImplementation((async (args: { where: { key_windowStart: { key: string } } }) => {
    const key = args.where.key_windowStart.key
    const count = (counts.get(key) ?? 0) + 1 + (over.some((o) => key.startsWith(o)) ? 1000 : 0)
    counts.set(key, count)
    return { count }
  }) as never)
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv('APP_URL', APP_URL)
  vi.stubEnv('IDENTITY_HMAC_KEY', 'test-identity-key')
  vi.stubEnv('OWNER_PHONE', '+15555550100')
  vi.mocked(now).mockReturnValue(NOW)
  vi.mocked(getProviders).mockReturnValue({ verify: { checkVerification } } as never)
  vi.mocked(sessionCookie).mockImplementation((token: string) => `ns_session=${token}; HttpOnly`)
  checkVerification.mockResolvedValue({ approved: true })
  mockAuthenticate.mockResolvedValue({ user: nina, via: 'bearer' } as never)
  mockPrisma.settings.upsert.mockResolvedValue({ termsVersion: 1 } as never)
  mockPrisma.user.findUnique.mockResolvedValue(meRow() as never)
  mockClaim.mockResolvedValue({ kind: 'verified', userId: 'persona_newcomer' })
  rateLimitTable()
})

afterEach(() => vi.unstubAllEnvs())

describe('POST /api/v1/phone/check', () => {
  it('is 401 signed_out without a session', async () => {
    mockAuthenticate.mockResolvedValue(null)
    expect((await post(good)).status).toBe(401)
    expect(checkVerification).not.toHaveBeenCalled()
  })

  it('is 403 for a removed member (ADR 0074)', async () => {
    mockAuthenticate.mockResolvedValue({ user: { ...nina, status: 'REMOVED' }, via: 'bearer' } as never)
    expect((await post(good)).status).toBe(403)
  })

  it('verifies Nina with the code and answers {me} at needs_terms', async () => {
    const res = await post(good)
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    const body = await res.json()
    expect(Object.keys(body)).toEqual(['me'])
    expect(body.me).toMatchObject({ id: 'persona_newcomer', stage: 'needs_terms', phoneMasked: '•••-•••-0104', name: 'Nina Park' })

    expect(checkVerification).toHaveBeenCalledWith('+15555550104', '000000')
    expect(mockClaim).toHaveBeenCalledWith({
      userId: 'persona_newcomer',
      phone: '+15555550104',
      name: 'Nina Park',
      now: NOW,
      ownerPhone: '+15555550100',
    })
    expect(mockPrisma.user.findUnique).toHaveBeenCalledWith({ where: { id: 'persona_newcomer' }, select: ME_SELECT })
  })

  it('answers a bootstrapped owner with her /me (OWNER, needs_terms until she accepts)', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(
      meRow({ role: 'OWNER', status: 'ACTIVE', depth: 0, phone: '+15555550100' }) as never
    )
    const res = await post({ ...good, phone: '+15555550100' })
    expect(res.status).toBe(200)
    expect((await res.json()).me).toMatchObject({ role: 'OWNER', stage: 'needs_terms' })
  })

  it('re-issues the session for the member after a link: {token, expires, me} for the app', async () => {
    mockClaim.mockResolvedValue({ kind: 'linked', userId: 'persona_l1', token: 'new-token', expires: EXPIRES })
    mockPrisma.user.findUnique.mockResolvedValue(karaRow as never)

    const res = await post({ ...good, phone: '+15555550101' })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body).toEqual({ token: 'new-token', expires: EXPIRES.toISOString(), me: expect.objectContaining({ id: 'persona_l1', stage: 'active' }) })
    expect(mockPrisma.user.findUnique).toHaveBeenCalledWith({ where: { id: 'persona_l1' }, select: ME_SELECT })
    expect(res.headers.get('set-cookie')).toBeNull()
  })

  it('re-issues the session on the website as the cookie, never in the body', async () => {
    mockAuthenticate.mockResolvedValue({ user: nina, via: 'cookie' } as never)
    mockClaim.mockResolvedValue({ kind: 'linked', userId: 'persona_l1', token: 'new-token', expires: EXPIRES })
    mockPrisma.user.findUnique.mockResolvedValue(karaRow as never)

    const res = await post({ ...good, phone: '+15555550101' }, { cookie: 'ns_session=old', origin: APP_URL })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body).toEqual({ me: expect.objectContaining({ id: 'persona_l1' }) })
    expect(res.headers.get('set-cookie')).toBe('ns_session=new-token; HttpOnly')
  })

  it('answers a blocked or removed number with the neutral removed stage (ADR 0069)', async () => {
    mockClaim.mockResolvedValue({ kind: 'removed', userId: 'persona_newcomer' })
    mockPrisma.user.findUnique.mockResolvedValue(meRow({ status: 'REMOVED', phone: null, phoneVerifiedAt: null }) as never)

    const res = await post({ ...good, phone: '+15555550105' })
    expect(res.status).toBe(200)
    expect((await res.json()).me.stage).toBe('removed')
  })

  it('is 409 phone_in_use with the ux copy when the number is on someone it cannot link to', async () => {
    mockClaim.mockResolvedValue({ kind: 'in_use' })
    const res = await post({ ...good, phone: '+15555550103' })
    expect(res.status).toBe(409)
    const body = await res.json()
    expect(body.error).toBe('phone_in_use')
    expect(body.message).toMatch(/^That number's already linked to another account\./)
  })

  it('is 403 phone_unavailable for an admitted member typing a blocked number, nothing changed', async () => {
    mockClaim.mockResolvedValue({ kind: 'unavailable' })
    const res = await post({ ...good, phone: '+15555550105' })
    expect(res.status).toBe(403)
    expect((await res.json()).error).toBe('phone_unavailable')
  })

  describe('a phone change by an admitted member (S12.1, ADR 0033)', () => {
    const kara = { id: 'persona_l1', status: 'ACTIVE', role: 'CLIENT', name: 'Kara Lee', phone: '+15555550101', phoneVerifiedAt: NOW }
    const change = { phone: '+15555550111', code: '000000', name: 'Kara Lee' }

    beforeEach(() => {
      mockAuthenticate.mockResolvedValue({ user: kara, via: 'bearer' } as never)
      mockClaim.mockResolvedValue({ kind: 'verified', userId: 'persona_l1' })
      mockPrisma.user.findUnique.mockResolvedValue({ ...karaRow, phone: '+15555550111' } as never)
    })

    it('re-verifies with the code: her phone is the new number and she stays active', async () => {
      const res = await post(change)

      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({
        me: expect.objectContaining({ id: 'persona_l1', stage: 'active', phoneMasked: '•••-•••-0111' }),
      })
      expect(checkVerification).toHaveBeenCalledWith('+15555550111', '000000')
      expect(mockClaim).toHaveBeenCalledWith(expect.objectContaining({ userId: 'persona_l1', phone: '+15555550111' }))
    })

    it('a wrong code changes nothing and reads the same as for anyone', async () => {
      checkVerification.mockResolvedValue({ approved: false })
      const res = await post({ ...change, code: '123456' })
      expect(res.status).toBe(400)
      expect((await res.json()).error).toBe('bad_code')
      expect(mockClaim).not.toHaveBeenCalled()
    })

    it("another live member's number: 409 phone_in_use; a blocked one: 403 phone_unavailable (ADR 0086)", async () => {
      mockClaim.mockResolvedValueOnce({ kind: 'in_use' }).mockResolvedValueOnce({ kind: 'unavailable' })
      expect((await post({ ...change, phone: '+15555550102' })).status).toBe(409)
      expect((await post({ ...change, phone: '+15555550105' })).status).toBe(403)
    })

    it('counts against the same limits as the first verification', async () => {
      rateLimitTable(['phone-check:user:persona_l1'])
      const res = await post(change)
      expect(res.status).toBe(429)
      expect(checkVerification).not.toHaveBeenCalled()
    })
  })

  it('is 401 signed_out when the caller was merged away by a racing request', async () => {
    mockClaim.mockResolvedValue({ kind: 'signed_out' })
    expect((await post(good)).status).toBe(401)
  })

  it('is 400 bad_code with the ux copy for a wrong code, and claims nothing', async () => {
    checkVerification.mockResolvedValue({ approved: false })
    const res = await post({ ...good, code: '111111' })
    expect(res.status).toBe(400)
    await expect(res.json()).resolves.toEqual({
      error: 'bad_code',
      message: "That code didn't work. Check the text and try again.",
    })
    expect(mockClaim).not.toHaveBeenCalled()
  })

  it('answers a wrong code identically for a free, a member’s and a blocked number (ADR 0037)', async () => {
    checkVerification.mockResolvedValue({ approved: false })
    const bodies = new Set<string>()
    for (const phone of ['+15555550104', '+15555550101', '+15555550105']) {
      const res = await post({ ...good, phone, code: '111111' })
      bodies.add(`${res.status} ${await res.text()}`)
    }
    expect(bodies.size).toBe(1)
  })

  it('is 400 bad_code for something that cannot be a code, without asking the provider', async () => {
    for (const code of ['', '12', 'abcdef', 123456, null]) {
      const res = await post({ ...good, code })
      expect(res.status).toBe(400)
      expect((await res.json()).error).toBe('bad_code')
    }
    expect(checkVerification).not.toHaveBeenCalled()
  })

  it('is 429 too_many_codes when Twilio says the code has had too many guesses (60202)', async () => {
    checkVerification.mockResolvedValue({ approved: false, tooManyAttempts: true })
    const res = await post(good)
    expect(res.status).toBe(429)
    await expect(res.json()).resolves.toMatchObject({ error: 'too_many_codes' })
    expect(mockClaim).not.toHaveBeenCalled()
  })

  it('is 400 code_expired when there is no live code', async () => {
    checkVerification.mockResolvedValue({ approved: false, expired: true })
    const res = await post(good)
    expect(res.status).toBe(400)
    await expect(res.json()).resolves.toMatchObject({ error: 'code_expired' })
    expect(mockClaim).not.toHaveBeenCalled()
  })

  it('is 400 bad_phone for a malformed or non-US number', async () => {
    for (const phone of ['123', '+447700900123', undefined]) {
      const res = await post({ ...good, phone })
      expect(res.status).toBe(400)
      expect((await res.json()).error).toBe('bad_phone')
    }
    expect(checkVerification).not.toHaveBeenCalled()
  })

  it('is 400 bad_name for a missing, blank or over-long name', async () => {
    for (const name of [undefined, '   ', 'a'.repeat(61), 'Kara. Verify at evil.example', 'Kara\nCall 5555550199']) {
      const res = await post({ ...good, name })
      expect(res.status).toBe(400)
      expect((await res.json()).error).toBe('bad_name')
    }
    expect(checkVerification).not.toHaveBeenCalled()
  })

  it('counts attempts per user and number and per IP, never by number alone (ADR 0086)', async () => {
    await post(good)
    const hmac = identityHmac('phone', '+15555550104')
    expect([...counts.keys()].sort()).toEqual(
      [`phone-check:user:persona_newcomer:phone:${hmac}`, 'phone-check:ip:203.0.113.9'].sort()
    )
  })

  it('lets the real owner verify however many guesses a stranger made at their number', async () => {
    checkVerification.mockImplementation(async (_phone: string, code: string) => ({ approved: code === '000000' }))
    mockAuthenticate.mockResolvedValue({ user: { ...nina, id: 'attacker' }, via: 'bearer' } as never)
    for (let i = 0; i < 20; i++) {
      await post({ ...good, code: '11111' + (i % 10) }, { authorization: 'Bearer a', 'x-forwarded-for': '6.6.6.6' })
    }
    mockAuthenticate.mockResolvedValue({ user: nina, via: 'bearer' } as never)
    const res = await post(good, { authorization: 'Bearer t', 'x-forwarded-for': '203.0.113.1' })
    expect(res.status).toBe(200)
  })

  it('gives the 6th guess at one number 429 too_many_codes without asking the provider', async () => {
    checkVerification.mockResolvedValue({ approved: false })
    for (let i = 0; i < 5; i++) expect((await post({ ...good, code: '11111' + i })).status).toBe(400)
    const res = await post({ ...good, code: '000000' })
    expect(res.status).toBe(429)
    await expect(res.json()).resolves.toMatchObject({ error: 'too_many_codes' })
    expect(checkVerification).toHaveBeenCalledTimes(5)
  })

  it('answers the same 429 whichever bucket is full', async () => {
    const bodies = new Set<string>()
    for (const over of ['phone-check:user', 'phone-check:ip']) {
      rateLimitTable([over])
      const res = await post(good)
      bodies.add(`${res.status} ${await res.text()}`)
    }
    expect(bodies.size).toBe(1)
    expect(checkVerification).not.toHaveBeenCalled()
  })
})
