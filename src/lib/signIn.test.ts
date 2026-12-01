import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { Prisma } from '@prisma/client'
import { signInWithIdentity } from './signIn'
import { identityHmac } from './blocklist'
import { prisma } from '@/lib/db'

vi.mock('@/lib/db', () => ({
  prisma: {
    account: { findUnique: vi.fn() },
    user: { create: vi.fn(), update: vi.fn() },
    blockedIdentity: { findMany: vi.fn() },
  },
}))

const mockPrisma = vi.mocked(prisma, true)

const nina = { provider: 'apple' as const, sub: '001.abc', email: 'nina@privaterelay.appleid.com', emailVerified: true }
const kara = { id: 'persona_l1', status: 'ACTIVE', name: 'Kara Lee' }

function p2002() {
  return new Prisma.PrismaClientKnownRequestError('Unique constraint failed', { code: 'P2002', clientVersion: 'test' })
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv('IDENTITY_HMAC_KEY', 'test-identity-key')
  mockPrisma.blockedIdentity.findMany.mockResolvedValue([])
})
afterEach(() => {
  vi.unstubAllEnvs()
})

describe('signInWithIdentity', () => {
  it('creates a PENDING user with the Account on a first sign-in, keeping the name and email', async () => {
    mockPrisma.account.findUnique.mockResolvedValue(null)
    mockPrisma.user.create.mockResolvedValue({ id: 'u-new' } as never)

    await expect(signInWithIdentity(nina, { fullName: '  Nina Park ' })).resolves.toEqual({
      kind: 'user',
      userId: 'u-new',
    })
    expect(mockPrisma.account.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { provider_providerAccountId: { provider: 'apple', providerAccountId: '001.abc' } },
      })
    )
    expect(mockPrisma.user.create).toHaveBeenCalledWith({
      data: {
        status: 'PENDING',
        name: 'Nina Park',
        email: 'nina@privaterelay.appleid.com',
        accounts: { create: { provider: 'apple', providerAccountId: '001.abc', email: 'nina@privaterelay.appleid.com' } },
      },
      select: { id: true },
    })
  })

  it('needs neither a name nor an email', async () => {
    mockPrisma.account.findUnique.mockResolvedValue(null)
    mockPrisma.user.create.mockResolvedValue({ id: 'u-new' } as never)

    await signInWithIdentity({ provider: 'google', sub: 'g-9' }, { fullName: '   ' })
    expect(mockPrisma.user.create).toHaveBeenCalledWith({
      data: {
        status: 'PENDING',
        name: null,
        email: null,
        accounts: { create: { provider: 'google', providerAccountId: 'g-9', email: null } },
      },
      select: { id: true },
    })
  })

  it("returns the existing user for a known (provider, sub) and creates nothing", async () => {
    mockPrisma.account.findUnique.mockResolvedValue({ user: kara } as never)

    await expect(signInWithIdentity({ provider: 'google', sub: 'g-1' }, { fullName: 'Someone Else' })).resolves.toEqual({
      kind: 'user',
      userId: 'persona_l1',
    })
    expect(mockPrisma.user.create).not.toHaveBeenCalled()
    // The first non-empty name stays.
    expect(mockPrisma.user.update).not.toHaveBeenCalled()
  })

  it('fills a missing name on a returning user (first non-empty wins)', async () => {
    mockPrisma.account.findUnique.mockResolvedValue({ user: { ...kara, name: null } } as never)

    await signInWithIdentity({ provider: 'apple', sub: 'x' }, { fullName: 'Kara Lee' })
    expect(mockPrisma.user.update).toHaveBeenCalledWith({ where: { id: 'persona_l1' }, data: { name: 'Kara Lee' } })
  })

  it('never links by email: a new sub with a member\'s email is a new user', async () => {
    mockPrisma.account.findUnique.mockResolvedValue(null)
    mockPrisma.user.create.mockResolvedValue({ id: 'u-new' } as never)

    await expect(
      signInWithIdentity({ provider: 'google', sub: 'g-new', email: 'kara@example.com', emailVerified: true })
    ).resolves.toEqual({ kind: 'user', userId: 'u-new' })
    // Only (provider, sub) is ever looked up.
    expect(mockPrisma.account.findUnique).toHaveBeenCalledTimes(1)
  })

  it('checks the block list on the sub and the email', async () => {
    mockPrisma.account.findUnique.mockResolvedValue(null)
    mockPrisma.user.create.mockResolvedValue({ id: 'u-new' } as never)

    await signInWithIdentity(nina)
    expect(mockPrisma.blockedIdentity.findMany).toHaveBeenCalledWith({
      where: {
        OR: [
          { kind: 'email', valueHmac: identityHmac('email', nina.email) },
          { kind: 'apple', valueHmac: identityHmac('apple', nina.sub) },
        ],
      },
      select: { kind: true, valueHmac: true },
    })
  })

  it.each([
    ['sub', { kind: 'apple', value: '001.abc' }],
    ['email', { kind: 'email', value: 'NINA@privaterelay.appleid.com' }],
  ] as const)('a blocked %s with no account creates no user', async (_label, { kind, value }) => {
    mockPrisma.account.findUnique.mockResolvedValue(null)
    mockPrisma.blockedIdentity.findMany.mockResolvedValue([{ kind, valueHmac: identityHmac(kind, value) }] as never)

    await expect(signInWithIdentity(nina, { fullName: 'Nina Park' })).resolves.toEqual({ kind: 'blocked' })
    expect(mockPrisma.user.create).not.toHaveBeenCalled()
  })

  // verifyIdToken already drops unverified emails; this holds even if a
  // caller hands one over.
  it('neither stores nor matches an unverified email', async () => {
    mockPrisma.account.findUnique.mockResolvedValue(null)
    mockPrisma.user.create.mockResolvedValue({ id: 'u-mallory' } as never)
    mockPrisma.blockedIdentity.findMany.mockImplementation((async (args: { where: { OR: { kind: string }[] } }) =>
      args.where.OR.filter((c) => c.kind === 'email')) as never)

    const mallory = { provider: 'google' as const, sub: 'g-mallory', email: 'alice@example.com', emailVerified: false }
    await expect(signInWithIdentity(mallory)).resolves.toEqual({ kind: 'user', userId: 'u-mallory' })
    expect(mockPrisma.blockedIdentity.findMany).toHaveBeenCalledWith({
      where: { OR: [{ kind: 'google', valueHmac: identityHmac('google', 'g-mallory') }] },
      select: { kind: true, valueHmac: true },
    })
    expect(mockPrisma.user.create).toHaveBeenCalledWith({
      data: {
        status: 'PENDING',
        name: null,
        email: null,
        accounts: { create: { provider: 'google', providerAccountId: 'g-mallory', email: null } },
      },
      select: { id: true },
    })
  })

  it('gives an ordinary result to a blocked email claimed without verification', async () => {
    mockPrisma.account.findUnique.mockResolvedValue(null)
    mockPrisma.user.create.mockResolvedValue({ id: 'u-new' } as never)
    mockPrisma.blockedIdentity.findMany.mockResolvedValue([
      { kind: 'email', valueHmac: identityHmac('email', 'rae@example.com') },
    ] as never)

    await expect(
      signInWithIdentity({ provider: 'google', sub: 'g-x', email: 'rae@example.com' })
    ).resolves.toEqual({ kind: 'user', userId: 'u-new' })
  })

  it('signs a removed member back into their own (removed) user, so they can see the neutral screen and delete', async () => {
    mockPrisma.account.findUnique.mockResolvedValue({ user: { id: 'persona_removed', status: 'REMOVED', name: 'Rae' } } as never)
    mockPrisma.blockedIdentity.findMany.mockResolvedValue([
      { kind: 'apple', valueHmac: identityHmac('apple', 'dev-apple-sub-rae') },
    ] as never)

    await expect(signInWithIdentity({ provider: 'apple', sub: 'dev-apple-sub-rae' })).resolves.toEqual({
      kind: 'user',
      userId: 'persona_removed',
    })
  })

  it('refuses a blocked identity even on an account whose user is not removed', async () => {
    mockPrisma.account.findUnique.mockResolvedValue({ user: kara } as never)
    mockPrisma.blockedIdentity.findMany.mockResolvedValue([
      { kind: 'google', valueHmac: identityHmac('google', 'g-1') },
    ] as never)

    await expect(signInWithIdentity({ provider: 'google', sub: 'g-1' })).resolves.toEqual({ kind: 'blocked' })
  })

  it('never signs into a deleted tombstone', async () => {
    mockPrisma.account.findUnique.mockResolvedValue({ user: { id: 'u-dead', status: 'DELETED', name: null } } as never)

    await expect(signInWithIdentity({ provider: 'google', sub: 'g-1' })).resolves.toEqual({ kind: 'blocked' })
  })

  it('on a concurrent first sign-in (P2002) returns the user the other request created', async () => {
    mockPrisma.account.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ user: { id: 'u-race', status: 'PENDING', name: 'Nina Park' } } as never)
    mockPrisma.user.create.mockRejectedValue(p2002())

    await expect(signInWithIdentity(nina, { fullName: 'Nina Park' })).resolves.toEqual({ kind: 'user', userId: 'u-race' })
  })
})
