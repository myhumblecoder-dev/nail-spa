import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { Prisma } from '@prisma/client'
import { signInWithIdentity } from './signIn'
import { identityHmac } from './blocklist'
import { OWNER_BOOTSTRAP_LOCK } from './ownerBootstrap'
import { prisma } from '@/lib/db'

vi.mock('@/lib/db', () => ({
  prisma: {
    $transaction: vi.fn(),
    $executeRaw: vi.fn(),
    $queryRaw: vi.fn(),
    account: { findUnique: vi.fn() },
    user: { create: vi.fn(), update: vi.fn(), count: vi.fn() },
    joinRequest: { deleteMany: vi.fn() },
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
  // Unset unless a test sets them, so no other test can bootstrap an owner.
  vi.stubEnv('OWNER_EMAIL', '')
  vi.stubEnv('OWNER_APPLE_SUB', '')
  mockPrisma.blockedIdentity.findMany.mockResolvedValue([])
  mockPrisma.$transaction.mockImplementation((async (fn: (tx: typeof prisma) => Promise<unknown>) => fn(prisma)) as never)
  mockPrisma.$executeRaw.mockResolvedValue(0 as never)
  mockPrisma.$queryRaw.mockResolvedValue([{ status: 'PENDING' }] as never)
  mockPrisma.user.count.mockResolvedValue(0)
  mockPrisma.joinRequest.deleteMany.mockResolvedValue({ count: 0 } as never)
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

    await signInWithIdentity({ provider: 'apple', sub: 'g-9' }, { fullName: '   ' })
    expect(mockPrisma.user.create).toHaveBeenCalledWith({
      data: {
        status: 'PENDING',
        name: null,
        email: null,
        accounts: { create: { provider: 'apple', providerAccountId: 'g-9', email: null } },
      },
      select: { id: true },
    })
  })

  // The fullName is unsigned request text and becomes the name Yoyo's pushes
  // quote, so it passes personName or is not kept (AGENTS.md; review of #147).
  it.each([
    ['a bidi override', 'Nina‮krap'],
    ['a URL', 'Visit evil.example'],
    ['digits', 'Nina 555 0199'],
    ['a line break', 'Nina\nPark'],
  ])('stores no name when fullName carries %s, so the terms screen asks', async (_label, fullName) => {
    mockPrisma.account.findUnique.mockResolvedValue(null)
    mockPrisma.user.create.mockResolvedValue({ id: 'u-new' } as never)

    await signInWithIdentity(nina, { fullName })
    expect(mockPrisma.user.create.mock.calls[0][0]).toMatchObject({ data: { name: null } })
  })

  it('keeps an ordinary name, accents, apostrophes and one-letter names included', async () => {
    mockPrisma.account.findUnique.mockResolvedValue(null)
    mockPrisma.user.create.mockResolvedValue({ id: 'u-new' } as never)

    for (const fullName of ["Siobhán O'Neil", 'N']) {
      await signInWithIdentity(nina, { fullName })
    }
    expect(mockPrisma.user.create.mock.calls.map(([arg]) => (arg as { data: { name: string } }).data.name)).toEqual([
      "Siobhán O'Neil",
      'N',
    ])
  })

  it('never fills a returning user’s missing name with an unsafe fullName', async () => {
    mockPrisma.account.findUnique.mockResolvedValue({ user: { ...kara, name: null } } as never)

    await signInWithIdentity({ provider: 'apple', sub: 'x' }, { fullName: 'Kara‮eel' })
    expect(mockPrisma.user.update).not.toHaveBeenCalled()
  })

  it("returns the existing user for a known (provider, sub) and creates nothing", async () => {
    mockPrisma.account.findUnique.mockResolvedValue({ user: kara } as never)

    await expect(signInWithIdentity({ provider: 'apple', sub: 'g-1' }, { fullName: 'Someone Else' })).resolves.toEqual({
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
      signInWithIdentity({ provider: 'apple', sub: 'g-new', email: 'kara@example.com', emailVerified: true })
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

    const mallory = { provider: 'apple' as const, sub: 'g-mallory', email: 'alice@example.com', emailVerified: false }
    await expect(signInWithIdentity(mallory)).resolves.toEqual({ kind: 'user', userId: 'u-mallory' })
    expect(mockPrisma.blockedIdentity.findMany).toHaveBeenCalledWith({
      where: { OR: [{ kind: 'apple', valueHmac: identityHmac('apple', 'g-mallory') }] },
      select: { kind: true, valueHmac: true },
    })
    expect(mockPrisma.user.create).toHaveBeenCalledWith({
      data: {
        status: 'PENDING',
        name: null,
        email: null,
        accounts: { create: { provider: 'apple', providerAccountId: 'g-mallory', email: null } },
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
      signInWithIdentity({ provider: 'apple', sub: 'g-x', email: 'rae@example.com' })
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
      { kind: 'apple', valueHmac: identityHmac('apple', 'g-1') },
    ] as never)

    await expect(signInWithIdentity({ provider: 'apple', sub: 'g-1' })).resolves.toEqual({ kind: 'blocked' })
  })

  it('never signs into a deleted tombstone', async () => {
    mockPrisma.account.findUnique.mockResolvedValue({ user: { id: 'u-dead', status: 'DELETED', name: null } } as never)

    await expect(signInWithIdentity({ provider: 'apple', sub: 'g-1' })).resolves.toEqual({ kind: 'blocked' })
  })

  it('on a concurrent first sign-in (P2002) returns the user the other request created', async () => {
    mockPrisma.account.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ user: { id: 'u-race', status: 'PENDING', name: 'Nina Park' } } as never)
    mockPrisma.user.create.mockRejectedValue(p2002())

    await expect(signInWithIdentity(nina, { fullName: 'Nina Park' })).resolves.toEqual({ kind: 'user', userId: 'u-race' })
  })
})

// ---- Owner bootstrap (ADR 0110, Q1; architecture §2.4) ----------------------

describe('signInWithIdentity: owner bootstrap', () => {
  const AT = new Date('2026-12-04T15:00:00Z')
  const yoyo = { provider: 'apple' as const, sub: '001.yoyo', email: 'Yoyo@Example.com', emailVerified: true }
  const PROMOTED = {
    role: 'OWNER',
    status: 'ACTIVE',
    depth: 0,
    joinedVia: 'OWNER_BOOTSTRAP',
    invitedById: null,
    admittedAt: AT,
  }

  function firstSignIn() {
    mockPrisma.account.findUnique.mockResolvedValue(null)
    mockPrisma.user.create.mockResolvedValue({ id: 'u-yoyo' } as never)
  }
  const promoted = () =>
    mockPrisma.user.update.mock.calls.some(([arg]) => (arg as { data: { role?: string } }).data.role === 'OWNER')
  const sqlOf = (m: { mock: { calls: unknown[][] } }) => (m.mock.calls[0][0] as TemplateStringsArray).join('?')
  const order = (m: { mock: { invocationCallOrder: number[] } }) => m.mock.invocationCallOrder[0]

  it('promotes the user whose verified email is OWNER_EMAIL while no owner exists, case-insensitively', async () => {
    vi.stubEnv('OWNER_EMAIL', ' yoyo@EXAMPLE.com ')
    firstSignIn()

    await expect(signInWithIdentity(yoyo, { fullName: 'Yoyo', now: AT })).resolves.toEqual({ kind: 'user', userId: 'u-yoyo' })
    expect(mockPrisma.user.update).toHaveBeenCalledWith({ where: { id: 'u-yoyo' }, data: PROMOTED })
  })

  it('checks and promotes under the bootstrap advisory lock, with the user row locked before the owner count', async () => {
    vi.stubEnv('OWNER_EMAIL', 'yoyo@example.com')
    firstSignIn()

    await signInWithIdentity(yoyo, { now: AT })
    expect(sqlOf(mockPrisma.$executeRaw)).toContain('pg_advisory_xact_lock')
    expect(mockPrisma.$executeRaw.mock.calls[0].slice(1)).toEqual([OWNER_BOOTSTRAP_LOCK])
    expect(sqlOf(mockPrisma.$queryRaw)).toMatch(/FOR NO KEY UPDATE/)
    expect(order(mockPrisma.$executeRaw)).toBeLessThan(order(mockPrisma.$queryRaw))
    expect(order(mockPrisma.$queryRaw)).toBeLessThan(order(mockPrisma.user.count))
    expect(order(mockPrisma.user.count)).toBeLessThan(order(mockPrisma.user.update))
  })

  it('falls back to OWNER_APPLE_SUB when she signs in with Hide My Email', async () => {
    vi.stubEnv('OWNER_EMAIL', 'yoyo@example.com')
    vi.stubEnv('OWNER_APPLE_SUB', '001.yoyo')
    firstSignIn()

    await signInWithIdentity({ ...yoyo, email: 'x7q2@privaterelay.appleid.com' }, { now: AT })
    expect(mockPrisma.user.update).toHaveBeenCalledWith({ where: { id: 'u-yoyo' }, data: PROMOTED })
  })

  it('promotes a returning user too, by the email kept from her first sign-in', async () => {
    // Yoyo may have signed in before the variable was set; Apple may not send
    // the email again.
    vi.stubEnv('OWNER_EMAIL', 'yoyo@example.com')
    mockPrisma.account.findUnique.mockResolvedValue({
      user: { id: 'u-yoyo', status: 'PENDING', name: 'Yoyo', email: 'yoyo@example.com' },
    } as never)

    await signInWithIdentity({ provider: 'apple', sub: '001.yoyo' }, { now: AT })
    expect(mockPrisma.user.update).toHaveBeenCalledWith({ where: { id: 'u-yoyo' }, data: PROMOTED })
  })

  it('ends any join request she sent: an owner has no door to wait at', async () => {
    vi.stubEnv('OWNER_EMAIL', 'yoyo@example.com')
    firstSignIn()

    await signInWithIdentity(yoyo, { now: AT })
    expect(mockPrisma.joinRequest.deleteMany).toHaveBeenCalledWith({ where: { requesterId: 'u-yoyo' } })
  })

  it('does nothing once an owner exists: the variables are inert', async () => {
    vi.stubEnv('OWNER_EMAIL', 'yoyo@example.com')
    vi.stubEnv('OWNER_APPLE_SUB', '001.yoyo')
    firstSignIn()
    mockPrisma.user.count.mockResolvedValue(1)

    await expect(signInWithIdentity(yoyo, { now: AT })).resolves.toEqual({ kind: 'user', userId: 'u-yoyo' })
    expect(promoted()).toBe(false)
    expect(mockPrisma.joinRequest.deleteMany).not.toHaveBeenCalled()
  })

  it('leaves a non-matching sign-in PENDING without taking the lock', async () => {
    vi.stubEnv('OWNER_EMAIL', 'yoyo@example.com')
    vi.stubEnv('OWNER_APPLE_SUB', '001.yoyo')
    firstSignIn()

    await expect(signInWithIdentity(nina, { now: AT })).resolves.toEqual({ kind: 'user', userId: 'u-yoyo' })
    expect(mockPrisma.$transaction).not.toHaveBeenCalled()
    expect(promoted()).toBe(false)
  })

  it('never promotes a verified email that folds onto OWNER_EMAIL only through Unicode (U+212A)', async () => {
    vi.stubEnv('OWNER_EMAIL', 'kara@example.com')
    firstSignIn()

    await signInWithIdentity({ ...yoyo, email: 'Kara@example.com' }, { now: AT })
    expect(mockPrisma.$transaction).not.toHaveBeenCalled()
    expect(promoted()).toBe(false)
  })

  it('never matches an unverified email claim', async () => {
    vi.stubEnv('OWNER_EMAIL', 'yoyo@example.com')
    firstSignIn()

    await signInWithIdentity({ ...yoyo, sub: 'g-mallory', emailVerified: false }, { now: AT })
    expect(mockPrisma.$transaction).not.toHaveBeenCalled()
  })

  it('does nothing when neither variable is set', async () => {
    firstSignIn()
    await signInWithIdentity(yoyo, { now: AT })
    expect(mockPrisma.$transaction).not.toHaveBeenCalled()
  })

  it.each(['REMOVED', 'DELETED'])('never promotes a user found %s under the row lock', async (status) => {
    vi.stubEnv('OWNER_APPLE_SUB', '001.yoyo')
    mockPrisma.account.findUnique.mockResolvedValue({ user: { id: 'u-yoyo', status: 'REMOVED', name: 'Yoyo', email: null } } as never)
    // Read again under the row lock: a deletion may have committed in between.
    mockPrisma.$queryRaw.mockResolvedValue([{ status }] as never)

    await signInWithIdentity({ provider: 'apple', sub: '001.yoyo' }, { now: AT })
    expect(promoted()).toBe(false)
  })

  it('never promotes a blocked identity: there is no user to promote', async () => {
    vi.stubEnv('OWNER_APPLE_SUB', '001.yoyo')
    mockPrisma.account.findUnique.mockResolvedValue(null)
    mockPrisma.blockedIdentity.findMany.mockResolvedValue([{ kind: 'apple', valueHmac: identityHmac('apple', '001.yoyo') }] as never)

    await expect(signInWithIdentity({ provider: 'apple', sub: '001.yoyo' }, { now: AT })).resolves.toEqual({ kind: 'blocked' })
    expect(mockPrisma.$transaction).not.toHaveBeenCalled()
  })

  it('never links or merges: a matching new sub becomes its own user, and only that user is written', async () => {
    vi.stubEnv('OWNER_EMAIL', 'yoyo@example.com')
    firstSignIn()

    await signInWithIdentity(yoyo, { now: AT })
    expect(mockPrisma.account.findUnique).toHaveBeenCalledTimes(1)
    for (const [arg] of mockPrisma.user.update.mock.calls) expect((arg as { where: unknown }).where).toEqual({ id: 'u-yoyo' })
  })
})
