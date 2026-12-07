import { describe, it, expect, vi, beforeEach } from 'vitest'
import { hit, windowStart, clientIp, expireWindows, SIGNIN_LIMIT, signInLimit, LONGEST_WINDOW_MS, JOIN_REQUEST_LIMIT, INVITE_PREVIEW_LIMIT } from './rateLimit'
import { INVITE_CREATE_LIMIT } from './invites'
import { prisma } from '@/lib/db'

vi.mock('@/lib/db', () => ({
  prisma: { rateLimit: { upsert: vi.fn(), deleteMany: vi.fn() } },
}))

const mockPrisma = vi.mocked(prisma, true)
const HOUR = 60 * 60 * 1000

beforeEach(() => {
  vi.resetAllMocks()
})

describe('windowStart', () => {
  it('floors to fixed windows from the epoch', () => {
    expect(windowStart(new Date('2026-12-01T10:59:59.999Z'), HOUR)).toEqual(new Date('2026-12-01T10:00:00Z'))
    expect(windowStart(new Date('2026-12-01T11:00:00Z'), HOUR)).toEqual(new Date('2026-12-01T11:00:00Z'))
  })
})

describe('hit', () => {
  it('counts one hit in the current window with an atomic upsert', async () => {
    mockPrisma.rateLimit.upsert.mockResolvedValue({ count: 1 } as never)
    const now = new Date('2026-12-01T10:15:00Z')

    await expect(hit('signin:ip:1.2.3.4', 30, HOUR, now)).resolves.toEqual({
      allowed: true,
      count: 1,
      resetAt: new Date('2026-12-01T11:00:00Z'),
    })
    expect(mockPrisma.rateLimit.upsert).toHaveBeenCalledWith({
      where: { key_windowStart: { key: 'signin:ip:1.2.3.4', windowStart: new Date('2026-12-01T10:00:00Z') } },
      create: { key: 'signin:ip:1.2.3.4', windowStart: new Date('2026-12-01T10:00:00Z'), count: 1 },
      update: { count: { increment: 1 } },
      select: { count: true },
    })
  })

  it('allows the limit-th hit and refuses the one after', async () => {
    const now = new Date('2026-12-01T10:15:00Z')
    mockPrisma.rateLimit.upsert.mockResolvedValueOnce({ count: 30 } as never)
    expect((await hit('k', 30, HOUR, now)).allowed).toBe(true)
    mockPrisma.rateLimit.upsert.mockResolvedValueOnce({ count: 31 } as never)
    expect((await hit('k', 30, HOUR, now)).allowed).toBe(false)
  })
})

describe('clientIp', () => {
  const req = (headers: Record<string, string>) => new Request('http://localhost/x', { headers })

  it("is x-forwarded-for's first hop (the one Vercel sets)", () => {
    expect(clientIp(req({ 'x-forwarded-for': '203.0.113.7, 10.0.0.1' }))).toBe('203.0.113.7')
    expect(clientIp(req({ 'x-forwarded-for': ' 203.0.113.7 ' }))).toBe('203.0.113.7')
  })

  it('accepts IPv6', () => {
    expect(clientIp(req({ 'x-forwarded-for': '2001:db8::1, 10.0.0.1' }))).toBe('2001:db8::1')
  })

  // The key is built from the header, so a sender must not be able to make
  // it arbitrarily long or shaped (one fresh bucket per request).
  it.each([
    ['not an IP', 'evil'],
    ['an over-long value', `1.2.3.4${'x'.repeat(100)}`],
    ['a key-shaped value', '1.2.3.4:signin'],
    ['an invalid IPv4', '999.1.1.1'],
  ])('is "unknown" for %s', (_label, value) => {
    expect(clientIp(req({ 'x-forwarded-for': value }))).toBe('unknown')
  })

  it('is "unknown" without the header, so such requests share one bucket', () => {
    expect(clientIp(req({}))).toBe('unknown')
    expect(clientIp(req({ 'x-forwarded-for': '' }))).toBe('unknown')
  })
})

describe('SIGNIN_LIMIT', () => {
  it('is 30 an hour per IP (architecture §8.1)', () => {
    expect(SIGNIN_LIMIT).toMatchObject({ limit: 30, windowMs: HOUR })
    expect(SIGNIN_LIMIT.key('1.2.3.4')).toBe('signin:ip:1.2.3.4')
  })
})

describe('signInLimit (#179)', () => {
  it('is the production 30 whenever dev tools are off', () => {
    expect(signInLimit(false)).toBe(30)
    expect(signInLimit(false)).toBe(SIGNIN_LIMIT.limit)
  })

  it('is 300 only when dev tools are on, so a full local UI suite from one IP fits', () => {
    expect(signInLimit(true)).toBe(300)
  })
})

describe('expireWindows (S11.2 rateLimitCleanup)', () => {
  it('deletes only windows that started more than the longest window ago, so no live count resets', async () => {
    mockPrisma.rateLimit.deleteMany.mockResolvedValue({ count: 4 } as never)
    const now = new Date('2026-12-02T10:00:00Z')

    expect(await expireWindows(now)).toBe(4)
    expect(mockPrisma.rateLimit.deleteMany).toHaveBeenCalledWith({
      where: { windowStart: { lt: new Date('2026-12-01T10:00:00Z') } },
    })
    expect(LONGEST_WINDOW_MS).toBe(24 * HOUR)
  })

  it('every named limit fits inside what the cleanup keeps', () => {
    for (const l of [SIGNIN_LIMIT, JOIN_REQUEST_LIMIT, INVITE_PREVIEW_LIMIT, INVITE_CREATE_LIMIT]) {
      expect(l.windowMs).toBeLessThanOrEqual(LONGEST_WINDOW_MS)
    }
  })

  it('hit refuses a window longer than the cleanup keeps: the cron would reset it mid-window', async () => {
    await expect(hit('k', 1, LONGEST_WINDOW_MS + 1, new Date())).rejects.toThrow(/window/)
    expect(mockPrisma.rateLimit.upsert).not.toHaveBeenCalled()
  })
})
