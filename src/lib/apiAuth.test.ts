import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createHash } from 'node:crypto'
import { createBearerSession, authenticateBearer, revokeBearerSession, hashToken } from './apiAuth'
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
