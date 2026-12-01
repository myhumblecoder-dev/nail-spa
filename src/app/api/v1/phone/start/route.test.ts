import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { POST } from './route'
import { prisma } from '@/lib/db'
import { authenticate } from '@/lib/apiAuth'
import { now } from '@/lib/clock'
import { getProviders } from '@/lib/providers'
import { identityHmac } from '@/lib/blocklist'

// Only the rate-limit table is mocked: the route must never look up who
// holds a number or whether it is blocked, so any other query would throw.
vi.mock('@/lib/db', () => ({ prisma: { rateLimit: { upsert: vi.fn() } } }))
vi.mock('@/lib/apiAuth', () => ({ authenticate: vi.fn() }))
vi.mock('@/lib/clock', () => ({ now: vi.fn() }))
vi.mock('@/lib/providers', () => ({ getProviders: vi.fn() }))

const mockPrisma = vi.mocked(prisma, true)
const mockAuthenticate = vi.mocked(authenticate)
const startVerification = vi.fn()

const APP_URL = 'http://localhost:3000'
const NOW = new Date('2026-12-01T15:00:00Z')
const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR

const nina = { id: 'persona_newcomer', status: 'PENDING', role: 'CLIENT', phone: null, phoneVerifiedAt: null }

const post = (body: unknown, headers: Record<string, string> = { authorization: 'Bearer t' }) =>
  POST(
    new Request(`${APP_URL}/api/v1/phone/start`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.9', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    })
  )

// A RateLimit table in memory: one row per (key, windowStart), like Postgres.
// `counts` totals hits by key; `over` names keys already at their limit.
let counts: Map<string, number>
function rateLimitTable(over: string[] = []) {
  counts = new Map()
  const rows = new Map<string, number>()
  mockPrisma.rateLimit.upsert.mockImplementation((async (args: {
    where: { key_windowStart: { key: string; windowStart: Date } }
  }) => {
    const { key, windowStart } = args.where.key_windowStart
    const row = `${key}@${windowStart.toISOString()}`
    const count = (rows.get(row) ?? 0) + 1 + (over.some((o) => key.startsWith(o)) ? 1000 : 0)
    rows.set(row, count)
    counts.set(key, (counts.get(key) ?? 0) + 1)
    return { count }
  }) as never)
}

const as = (id: string) => mockAuthenticate.mockResolvedValue({ user: { ...nina, id }, via: 'bearer' } as never)
const from = (ip: string) => ({ authorization: 'Bearer t', 'x-forwarded-for': ip })

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv('APP_URL', APP_URL)
  vi.stubEnv('IDENTITY_HMAC_KEY', 'test-identity-key')
  vi.mocked(now).mockReturnValue(NOW)
  vi.mocked(getProviders).mockReturnValue({ verify: { startVerification } } as never)
  startVerification.mockResolvedValue({ ok: true })
  mockAuthenticate.mockResolvedValue({ user: nina, via: 'bearer' } as never)
  rateLimitTable()
})

afterEach(() => vi.unstubAllEnvs())

describe('POST /api/v1/phone/start', () => {
  it('is 401 signed_out without a session, and sends nothing', async () => {
    mockAuthenticate.mockResolvedValue(null)
    const res = await post({ phone: '+15555550104' })
    expect(res.status).toBe(401)
    expect(startVerification).not.toHaveBeenCalled()
  })

  it('is 403 for a removed member (ADR 0074)', async () => {
    mockAuthenticate.mockResolvedValue({ user: { ...nina, status: 'REMOVED' }, via: 'bearer' } as never)
    expect((await post({ phone: '+15555550104' })).status).toBe(403)
    expect(startVerification).not.toHaveBeenCalled()
  })

  it('sends a code to the number in E.164 and answers 200 {sent: true}, never cached', async () => {
    const res = await post({ phone: '(555) 555-0104' })
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toEqual({ sent: true })
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(startVerification).toHaveBeenCalledWith('+15555550104')
  })

  it('answers identically for a free number, a member’s number, the owner’s and a blocked one (ADR 0037)', async () => {
    const answers = []
    for (const phone of ['+15555550104', '+15555550101', '+15555550100', '+15555550105']) {
      const res = await post({ phone })
      answers.push({ status: res.status, body: await res.text(), headers: [...res.headers.entries()] })
    }
    expect(new Set(answers.map((a) => JSON.stringify(a))).size).toBe(1)
    expect(startVerification).toHaveBeenCalledTimes(4)
  })

  it('answers the same 200 when the provider refuses the number, so a refusal reveals nothing', async () => {
    startVerification.mockResolvedValue({ ok: false, error: 'landline' })
    const res = await post({ phone: '+15555550104' })
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toEqual({ sent: true })
  })

  it('is 400 bad_phone for malformed or non-US input only, and sends nothing', async () => {
    for (const body of [{ phone: '123' }, { phone: '+447700900123' }, { phone: 15555550104 }, {}, 'not json']) {
      const res = await post(body)
      expect(res.status).toBe(400)
      expect((await res.json()).error).toBe('bad_phone')
    }
    expect(startVerification).not.toHaveBeenCalled()
  })

  it('counts the user (hour and day), the number by HMAC and the IP', async () => {
    await post({ phone: '+15555550104' })
    const hmac = identityHmac('phone', '+15555550104')
    expect([...counts.keys()].sort()).toEqual(
      [
        'phone-start:user:persona_newcomer:hour',
        'phone-start:user:persona_newcomer:day',
        `phone-start:phone:${hmac}`,
        'phone-start:ip:203.0.113.9',
      ].sort()
    )
    // The windows are the fixed hour and day holding now.
    const windows = mockPrisma.rateLimit.upsert.mock.calls.map(
      (c) => (c[0] as { where: { key_windowStart: { windowStart: Date } } }).where.key_windowStart.windowStart.getTime()
    )
    expect(windows).toContain(Math.floor(NOW.getTime() / HOUR) * HOUR)
    expect(windows).toContain(Math.floor(NOW.getTime() / DAY) * DAY)
  })

  it('gives the 6th send in an hour 429 too_many_codes and sends nothing more', async () => {
    for (let i = 0; i < 5; i++) {
      // A different number each time, so only the per-user hour bucket fills.
      expect((await post({ phone: `+1555555020${i}` })).status).toBe(200)
    }
    const res = await post({ phone: '+15555550209' })
    expect(res.status).toBe(429)
    await expect(res.json()).resolves.toMatchObject({ error: 'too_many_codes' })
    expect(startVerification).toHaveBeenCalledTimes(5)
  })

  it('answers the same 429 whichever bucket is full, so it never says whose number it is', async () => {
    const bodies = []
    for (const over of ['phone-start:user', 'phone-start:phone', 'phone-start:ip']) {
      rateLimitTable([over])
      const res = await post({ phone: '+15555550101' })
      expect(res.status).toBe(429)
      bodies.push(await res.text())
    }
    expect(new Set(bodies).size).toBe(1)
    expect(startVerification).not.toHaveBeenCalled()
  })

  describe('a stranger cannot lock someone out of their own number (ADR 0086)', () => {
    const victim = { phone: '+15555550101' }

    it('a fourth send to one number within ten minutes is refused, whoever asks', async () => {
      as('attacker')
      for (let i = 0; i < 3; i++) expect((await post(victim, from('6.6.6.6'))).status).toBe(200)
      as('persona_l1')
      expect((await post(victim, from('203.0.113.1'))).status).toBe(429)
    })

    it('the real owner can send again in the next ten-minute window', async () => {
      as('attacker')
      for (let i = 0; i < 6; i++) await post(victim, from('6.6.6.6'))
      vi.mocked(now).mockReturnValue(new Date(NOW.getTime() + 10 * 60 * 1000))
      as('persona_l1')
      const res = await post(victim, from('203.0.113.1'))
      expect(res.status).toBe(200)
      expect(startVerification).toHaveBeenLastCalledWith('+15555550101')
    })
  })
})
