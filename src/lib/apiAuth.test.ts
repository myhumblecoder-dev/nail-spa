import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createHash } from 'node:crypto'
import { createBearerSession, authenticateBearer, revokeBearerSession, hashToken } from './apiAuth'
import { prisma } from '@/lib/db'

vi.mock('@/lib/db', () => ({
  prisma: {
    session: { create: vi.fn(), findUnique: vi.fn(), deleteMany: vi.fn() },
  },
}))

const mockPrisma = vi.mocked(prisma, true)
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex')
const withBearer = (token: string) =>
  new Request('http://localhost/api', { headers: { authorization: `Bearer ${token}` } })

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
})

describe('authenticateBearer', () => {
  beforeEach(() => vi.resetAllMocks())

  it('looks the session up by hash and returns its user', async () => {
    const user = { id: 'user-1' }
    mockPrisma.session.findUnique.mockResolvedValue({
      expires: new Date(Date.now() + 60_000),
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
      expires: new Date(Date.now() - 1),
      user: { id: 'user-1' },
    } as never)

    await expect(authenticateBearer(withBearer('tok'))).resolves.toBeNull()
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
