import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createHash } from 'node:crypto'
import {
  createBearerSession,
  authenticateBearer,
  revokeBearerSession,
  hashToken,
  authenticate,
  revokeSession,
  revokeAllSessions,
  sessionCookie,
  clearSessionCookie,
  SESSION_COOKIE,
} from './apiAuth'
import { prisma } from '@/lib/db'
import { setNow, resetNow } from '@/lib/clock'

vi.mock('@/lib/db', () => ({
  prisma: {
    session: { create: vi.fn(), findUnique: vi.fn(), deleteMany: vi.fn() },
  },
}))

const mockPrisma = vi.mocked(prisma, true)
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex')
const withBearer = (token: string) =>
  new Request('http://localhost/api', { headers: { authorization: `Bearer ${token}` } })

// Expiry is driven through the dev clock, as a developer would on the local
// stack, so these tests fail if apiAuth ever reads the wall clock again.
const DEV_NOW = new Date('2026-12-01T22:05:00Z')
const DAY_MS = 24 * 60 * 60 * 1000

beforeEach(() => {
  vi.stubEnv('NODE_ENV', 'development')
  vi.stubEnv('DEV_AUTH', '1')
  vi.stubEnv('DEV_NOW', '')
  setNow(DEV_NOW)
})

afterEach(() => {
  resetNow()
  vi.unstubAllEnvs()
})

describe('hashToken', () => {
  it('is the sha256 hex of the token', () => {
    expect(hashToken('abc')).toBe(sha256('abc'))
  })
})

describe('createBearerSession', () => {
  beforeEach(() => vi.resetAllMocks())

  it('stores only the hash, and returns the plain token to the caller', async () => {
    const { sessionToken } = await createBearerSession('user-1')

    expect(sessionToken).toMatch(/^[0-9a-f]{64}$/)
    const data = mockPrisma.session.create.mock.calls[0][0].data as Record<string, unknown>
    expect(data.tokenHash).toBe(sha256(sessionToken))
    expect(Object.values(data)).not.toContain(sessionToken)
  })

  it('expires 30 days after the clock\'s now', async () => {
    const { expires } = await createBearerSession('user-1')

    expect(expires.toISOString()).toBe(new Date(DEV_NOW.getTime() + 30 * DAY_MS).toISOString())
    const data = mockPrisma.session.create.mock.calls[0][0].data as { expires: Date }
    expect(data.expires).toEqual(expires)
  })
})

describe('authenticateBearer', () => {
  beforeEach(() => vi.resetAllMocks())

  it('looks the session up by hash and returns its user', async () => {
    const user = { id: 'user-1' }
    mockPrisma.session.findUnique.mockResolvedValue({
      expires: new Date(DEV_NOW.getTime() + 60_000),
      user,
    } as never)

    await expect(authenticateBearer(withBearer('tok'))).resolves.toBe(user)
    expect(mockPrisma.session.findUnique).toHaveBeenCalledWith({
      where: { tokenHash: sha256('tok') },
      include: { user: true },
    })
  })

  it('rejects an expired session even if the row still exists', async () => {
    mockPrisma.session.findUnique.mockResolvedValue({
      expires: new Date(DEV_NOW.getTime() - 1),
      user: { id: 'user-1' },
    } as never)

    await expect(authenticateBearer(withBearer('tok'))).resolves.toBeNull()
  })

  it('expires a session when the dev clock moves past its expiry', async () => {
    const user = { id: 'user-1' }
    mockPrisma.session.findUnique.mockResolvedValue({
      expires: new Date(DEV_NOW.getTime() + DAY_MS),
      user,
    } as never)

    await expect(authenticateBearer(withBearer('tok'))).resolves.toBe(user)

    // Exactly at expiry is already expired.
    setNow(new Date(DEV_NOW.getTime() + DAY_MS))
    await expect(authenticateBearer(withBearer('tok'))).resolves.toBeNull()
  })

  it('honours a session the dev clock has not reached, even if the wall clock has', async () => {
    // Moving the dev clock into the past must not sign anyone out.
    setNow(new Date('2020-01-01T00:00:00Z'))
    const user = { id: 'user-1' }
    mockPrisma.session.findUnique.mockResolvedValue({
      expires: new Date('2020-01-02T00:00:00Z'),
      user,
    } as never)

    await expect(authenticateBearer(withBearer('tok'))).resolves.toBe(user)
  })

  it('returns null without a bearer header', async () => {
    await expect(authenticateBearer(new Request('http://localhost/api'))).resolves.toBeNull()
    expect(mockPrisma.session.findUnique).not.toHaveBeenCalled()
  })
})

describe('revokeBearerSession', () => {
  beforeEach(() => vi.resetAllMocks())

  it('deletes by hash', async () => {
    mockPrisma.session.deleteMany.mockResolvedValue({ count: 1 })

    await expect(revokeBearerSession(withBearer('tok'))).resolves.toBe(1)
    expect(mockPrisma.session.deleteMany).toHaveBeenCalledWith({
      where: { tokenHash: sha256('tok') },
    })
  })
})

const withCookie = (cookie: string) => new Request('http://localhost/api', { headers: { cookie } })
const live = (user: object) => ({ id: 'sess-1', expires: new Date(DEV_NOW.getTime() + 60_000), user })

describe('authenticate', () => {
  beforeEach(() => vi.resetAllMocks())

  it('reads the bearer header and reports it as the way in', async () => {
    const user = { id: 'user-1', status: 'ACTIVE' }
    mockPrisma.session.findUnique.mockResolvedValue(live(user) as never)

    await expect(authenticate(withBearer('tok'))).resolves.toEqual({ user, via: 'bearer' })
    expect(mockPrisma.session.findUnique).toHaveBeenCalledWith({
      where: { tokenHash: sha256('tok') },
      include: { user: true },
    })
  })

  it('falls back to the ns_session cookie, looked up by hash', async () => {
    const user = { id: 'user-2', status: 'ACTIVE' }
    mockPrisma.session.findUnique.mockResolvedValue(live(user) as never)

    await expect(authenticate(withCookie(`theme=dark; ${SESSION_COOKIE}=ctok; other=1`))).resolves.toEqual({
      user,
      via: 'cookie',
    })
    expect(mockPrisma.session.findUnique).toHaveBeenCalledWith({
      where: { tokenHash: sha256('ctok') },
      include: { user: true },
    })
  })

  it('prefers the bearer header when both are present', async () => {
    mockPrisma.session.findUnique.mockResolvedValue(live({ id: 'user-1', status: 'ACTIVE' }) as never)
    const request = new Request('http://localhost/api', {
      headers: { authorization: 'Bearer btok', cookie: `${SESSION_COOKIE}=ctok` },
    })

    await expect(authenticate(request)).resolves.toMatchObject({ via: 'bearer' })
    expect(mockPrisma.session.findUnique).toHaveBeenCalledTimes(1)
    expect(mockPrisma.session.findUnique.mock.calls[0][0].where).toEqual({ tokenHash: sha256('btok') })
  })

  it('returns null with neither header nor cookie', async () => {
    await expect(authenticate(withCookie('theme=dark'))).resolves.toBeNull()
    expect(mockPrisma.session.findUnique).not.toHaveBeenCalled()
  })

  it('returns null for an unknown token', async () => {
    mockPrisma.session.findUnique.mockResolvedValue(null)
    await expect(authenticate(withCookie(`${SESSION_COOKIE}=nope`))).resolves.toBeNull()
  })

  it('rejects an expired session and deletes its row', async () => {
    mockPrisma.session.findUnique.mockResolvedValue({
      id: 'sess-old',
      expires: new Date(DEV_NOW.getTime() - 1),
      user: { id: 'user-1', status: 'ACTIVE' },
    } as never)
    mockPrisma.session.deleteMany.mockResolvedValue({ count: 1 })

    await expect(authenticate(withCookie(`${SESSION_COOKIE}=old`))).resolves.toBeNull()
    expect(mockPrisma.session.deleteMany).toHaveBeenCalledWith({ where: { id: 'sess-old' } })
  })

  it("never authenticates a deleted account's tombstone", async () => {
    mockPrisma.session.findUnique.mockResolvedValue(live({ id: 'user-1', status: 'DELETED' }) as never)
    await expect(authenticate(withBearer('tok'))).resolves.toBeNull()
  })

  it('still authenticates a removed member, so /me can show them the removed screen', async () => {
    const user = { id: 'user-1', status: 'REMOVED' }
    mockPrisma.session.findUnique.mockResolvedValue(live(user) as never)
    await expect(authenticate(withBearer('tok'))).resolves.toEqual({ user, via: 'bearer' })
  })
})

describe('revokeSession', () => {
  beforeEach(() => vi.resetAllMocks())

  it('deletes the cookie session by hash when there is no bearer', async () => {
    mockPrisma.session.deleteMany.mockResolvedValue({ count: 1 })

    await expect(revokeSession(withCookie(`${SESSION_COOKIE}=ctok`))).resolves.toBe(1)
    expect(mockPrisma.session.deleteMany).toHaveBeenCalledWith({ where: { tokenHash: sha256('ctok') } })
  })

  it('deletes the bearer session first', async () => {
    mockPrisma.session.deleteMany.mockResolvedValue({ count: 1 })

    await revokeSession(withBearer('btok'))
    expect(mockPrisma.session.deleteMany).toHaveBeenCalledWith({ where: { tokenHash: sha256('btok') } })
  })

  it('is 0 without a session', async () => {
    await expect(revokeSession(new Request('http://localhost/api'))).resolves.toBe(0)
    expect(mockPrisma.session.deleteMany).not.toHaveBeenCalled()
  })
})

describe('revokeAllSessions', () => {
  beforeEach(() => vi.resetAllMocks())

  it('deletes every session the user has, signing out every device', async () => {
    mockPrisma.session.deleteMany.mockResolvedValue({ count: 3 })

    await expect(revokeAllSessions('user-1')).resolves.toBe(3)
    expect(mockPrisma.session.deleteMany).toHaveBeenCalledWith({ where: { userId: 'user-1' } })
  })
})

describe('sessionCookie', () => {
  it('is HttpOnly, Secure, SameSite=Lax, Path=/ for an https app, living as long as the session', () => {
    vi.stubEnv('APP_URL', 'https://nailspa.example')
    const cookie = sessionCookie('tok')

    expect(cookie.startsWith(`${SESSION_COOKIE}=tok;`)).toBe(true)
    for (const part of ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/', `Max-Age=${30 * 24 * 60 * 60}`]) {
      expect(cookie.split('; ')).toContain(part)
    }
  })

  it('drops Secure on http://localhost, where Safari would refuse to store it', () => {
    vi.stubEnv('APP_URL', 'http://localhost:3000')
    const parts = sessionCookie('tok').split('; ')

    expect(parts).not.toContain('Secure')
    expect(parts).toEqual(expect.arrayContaining(['HttpOnly', 'SameSite=Lax', 'Path=/']))
  })

  it('keeps Secure for any other http origin, and when APP_URL is unset', () => {
    vi.stubEnv('APP_URL', 'http://nailspa.example')
    expect(sessionCookie('tok').split('; ')).toContain('Secure')
    vi.stubEnv('APP_URL', '')
    expect(sessionCookie('tok').split('; ')).toContain('Secure')
  })

  it('clearSessionCookie empties it with the same attributes', () => {
    vi.stubEnv('APP_URL', 'https://nailspa.example')
    const parts = clearSessionCookie().split('; ')

    expect(parts[0]).toBe(`${SESSION_COOKIE}=`)
    expect(parts).toEqual(expect.arrayContaining(['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/', 'Max-Age=0']))
  })
})
