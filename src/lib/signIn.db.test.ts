/**
 * Sign-in and the rate limit against the local Docker Postgres (`pnpm
 * test:db`): the (provider, sub) unique index and the RateLimit upsert are
 * what make concurrent first sign-ins and concurrent hits safe, so they are
 * proven on a real database. Needs the seed (`pnpm db:seed`): Kara, and Rae
 * with her apple Account and block rows.
 *
 * The database is shared with whatever else is running, so every sub and
 * key carries a per-run prefix and only those rows are removed.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { config } from 'dotenv'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
config({ path: join(root, '.env.local'), quiet: true })
config({ path: join(root, '.env'), quiet: true })

// Imported after dotenv so the client reads the local DATABASE_URL.
const { prisma } = await import('@/lib/db')
const { assertLocalDatabase } = await import('@/lib/localDbGuard')
const { identityHmac } = await import('@/lib/blocklist')
const { signInWithIdentity } = await import('@/lib/signIn')
const { hit } = await import('@/lib/rateLimit')

const RUN = `dbtest-${process.pid}-${Date.now()}`
const sub = (name: string) => `${RUN}-${name}`
const RACERS = 8

beforeAll(async () => {
  assertLocalDatabase(process.env.DATABASE_URL)
  const rae = await prisma.account.findUnique({
    where: { provider_providerAccountId: { provider: 'apple', providerAccountId: 'dev-apple-sub-rae' } },
  })
  if (!rae) throw new Error('Rae is missing: run `pnpm db:seed` first')
})
afterAll(async () => {
  const accounts = await prisma.account.findMany({ where: { providerAccountId: { startsWith: RUN } } })
  await prisma.user.deleteMany({ where: { id: { in: accounts.map((a) => a.userId) } } })
  await prisma.blockedIdentity.deleteMany({ where: { name: RUN } })
  await prisma.rateLimit.deleteMany({ where: { key: { startsWith: RUN } } })
  await prisma.$disconnect()
})

describe('signInWithIdentity (database)', () => {
  it('creates one PENDING user on a first sign-in and returns it next time', async () => {
    const identity = { provider: 'apple' as const, sub: sub('nina') }
    const first = await signInWithIdentity(identity, { fullName: 'Nina Park' })
    expect(first.kind).toBe('user')
    const again = await signInWithIdentity(identity, { fullName: 'Other Name' })
    expect(again).toEqual(first)

    const user = await prisma.user.findUniqueOrThrow({ where: { id: (first as { userId: string }).userId } })
    expect(user).toMatchObject({ status: 'PENDING', name: 'Nina Park' })
  })

  it(`gives ${RACERS} concurrent first sign-ins one user and one account`, async () => {
    const identity = { provider: 'apple' as const, sub: sub('race') }
    const results = await Promise.all(Array.from({ length: RACERS }, () => signInWithIdentity(identity)))

    const ids = new Set(results.map((r) => (r.kind === 'user' ? r.userId : 'blocked')))
    expect(ids.size).toBe(1)
    expect(await prisma.account.count({ where: { providerAccountId: identity.sub } })).toBe(1)
  })

  it("signs Rae into her own removed user (the seed's blocked apple sub)", async () => {
    await expect(signInWithIdentity({ provider: 'apple', sub: 'dev-apple-sub-rae' })).resolves.toEqual({
      kind: 'user',
      userId: 'persona_removed',
    })
  })

  it('creates nothing for a blocked sub with no account', async () => {
    const blocked = sub('blocked')
    await prisma.blockedIdentity.create({ data: { kind: 'apple', valueHmac: identityHmac('apple', blocked), name: RUN } })
    const before = await prisma.user.count()

    await expect(signInWithIdentity({ provider: 'apple', sub: blocked })).resolves.toEqual({ kind: 'blocked' })
    expect(await prisma.user.count()).toBe(before)
  })

  it("refuses a new sub carrying Rae's blocked email", async () => {
    await expect(
      signInWithIdentity({ provider: 'apple', sub: sub('rae-again'), email: 'Rae@Example.com', emailVerified: true })
    ).resolves.toEqual({ kind: 'blocked' })
  })
})

describe('unverified email claims (database)', () => {
  it("lets an unverified claim of Rae's email through as an ordinary new user, storing no email", async () => {
    const result = await signInWithIdentity({ provider: 'apple', sub: sub('mallory'), email: 'rae@example.com', emailVerified: false })
    expect(result.kind).toBe('user')
    const user = await prisma.user.findUniqueOrThrow({
      where: { id: (result as { userId: string }).userId },
      include: { accounts: true },
    })
    expect(user.email).toBeNull()
    expect(user.accounts.map((a) => a.email)).toEqual([null])
  })
})

// ---- Owner bootstrap (ADR 0110, Q1; architecture §2.4) ----------------------
//
// These count owners across the whole database, so they demote the seeded
// owner for their duration and put her back. `fileParallelism: false` and the
// run lock (dbTestLock.ts) keep other db test files out meanwhile.

describe('owner bootstrap (database)', () => {
  const AT = new Date('2026-12-04T15:00:00Z')
  const ownerEmail = `${RUN}-yoyo@example.com`
  let seededOwners: string[] = []
  let saved: { email?: string; sub?: string }

  const yoyo = (name: string, email = ownerEmail.toUpperCase()) => ({
    provider: 'apple' as const,
    sub: sub(name),
    email,
    emailVerified: true,
  })
  const userOf = async (result: Awaited<ReturnType<typeof signInWithIdentity>>) =>
    prisma.user.findUniqueOrThrow({ where: { id: (result as { userId: string }).userId } })
  // Each test starts with no owner; whatever a test promoted goes back to a client.
  async function noOwner() {
    await prisma.user.updateMany({ where: { role: 'OWNER' }, data: { role: 'CLIENT' } })
    // If this fails, something outside this file made an owner: another run
    // on the same database (#105).
    expect(await prisma.user.count({ where: { role: 'OWNER' } })).toBe(0)
  }

  beforeAll(async () => {
    saved = { email: process.env.OWNER_EMAIL, sub: process.env.OWNER_APPLE_SUB }
    seededOwners = (await prisma.user.findMany({ where: { role: 'OWNER' }, select: { id: true } })).map((o) => o.id)
  })
  afterAll(async () => {
    process.env.OWNER_EMAIL = saved.email ?? ''
    process.env.OWNER_APPLE_SUB = saved.sub ?? ''
    await prisma.user.updateMany({ where: { role: 'OWNER', id: { notIn: seededOwners } }, data: { role: 'CLIENT' } })
    await prisma.user.updateMany({ where: { id: { in: seededOwners } }, data: { role: 'OWNER' } })
  })

  it('promotes the first sign-in whose verified email is OWNER_EMAIL (any case) while no owner exists', async () => {
    await noOwner()
    process.env.OWNER_EMAIL = ownerEmail
    process.env.OWNER_APPLE_SUB = ''

    const user = await userOf(await signInWithIdentity(yoyo('email-match'), { fullName: 'Yoyo', now: AT }))
    expect(user).toMatchObject({
      role: 'OWNER',
      status: 'ACTIVE',
      depth: 0,
      joinedVia: 'OWNER_BOOTSTRAP',
      invitedById: null,
      admittedAt: AT,
      name: 'Yoyo',
      // Untouched: the stage still asks her to accept the terms.
      termsVersion: null,
    })
  })

  it('falls back to OWNER_APPLE_SUB for a Hide My Email sign-in', async () => {
    await noOwner()
    process.env.OWNER_EMAIL = ownerEmail
    process.env.OWNER_APPLE_SUB = sub('relay')

    const user = await userOf(await signInWithIdentity(yoyo('relay', `${RUN}@privaterelay.appleid.com`), { now: AT }))
    expect(user).toMatchObject({ role: 'OWNER', status: 'ACTIVE', depth: 0, joinedVia: 'OWNER_BOOTSTRAP' })
  })

  it('refuses a match once an owner exists: the variables are inert', async () => {
    await noOwner()
    process.env.OWNER_EMAIL = ownerEmail
    process.env.OWNER_APPLE_SUB = sub('late-sub')
    await signInWithIdentity(yoyo('first-owner'), { now: AT })

    const byEmail = await userOf(await signInWithIdentity(yoyo('late-email'), { now: AT }))
    const bySub = await userOf(await signInWithIdentity({ provider: 'apple', sub: sub('late-sub') }, { now: AT }))
    for (const late of [byEmail, bySub]) expect(late).toMatchObject({ role: 'CLIENT', status: 'PENDING', depth: null })
    expect(await prisma.user.count({ where: { role: 'OWNER' } })).toBe(1)
  })

  it('leaves a non-matching sign-in PENDING', async () => {
    await noOwner()
    process.env.OWNER_EMAIL = ownerEmail
    process.env.OWNER_APPLE_SUB = sub('someone-else')

    const user = await userOf(
      await signInWithIdentity({ provider: 'apple', sub: sub('nina-b'), email: `${RUN}-nina@example.com`, emailVerified: true }, { now: AT })
    )
    expect(user).toMatchObject({ role: 'CLIENT', status: 'PENDING', depth: null, joinedVia: null })
    expect(await prisma.user.count({ where: { role: 'OWNER' } })).toBe(0)
  })

  it(`makes exactly one owner when ${RACERS} matching first sign-ins arrive at once`, async () => {
    await noOwner()
    process.env.OWNER_EMAIL = ownerEmail
    process.env.OWNER_APPLE_SUB = ''

    const results = await Promise.all(
      Array.from({ length: RACERS }, (_, i) => signInWithIdentity(yoyo(`racer-${i}`), { now: AT }))
    )
    const ids = results.map((r) => (r as { userId: string }).userId)
    expect(new Set(ids).size).toBe(RACERS)
    const owners = await prisma.user.findMany({ where: { role: 'OWNER' }, select: { id: true } })
    // By id, so a failure names the extra owner.
    expect(owners).toHaveLength(1)
    expect(ids).toContain(owners[0].id)
    expect(await prisma.user.count({ where: { id: { in: ids }, role: 'CLIENT', status: 'PENDING' } })).toBe(RACERS - 1)
  })
})

describe('hit (database)', () => {
  it('counts concurrent hits exactly and refuses past the limit', async () => {
    const key = `${RUN}:signin`
    const now = new Date('2026-12-01T10:15:00Z')
    const results = await Promise.all(Array.from({ length: 35 }, () => hit(key, 30, 60 * 60 * 1000, now)))

    expect(results.map((r) => r.count).sort((a, b) => a - b)).toEqual(Array.from({ length: 35 }, (_, i) => i + 1))
    expect(results.filter((r) => r.allowed)).toHaveLength(30)
    // A new window starts from zero.
    await expect(hit(key, 30, 60 * 60 * 1000, new Date('2026-12-01T11:00:00Z'))).resolves.toMatchObject({
      allowed: true,
      count: 1,
    })
  })
})
