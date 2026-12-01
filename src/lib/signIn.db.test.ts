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
    const identity = { provider: 'google' as const, sub: sub('race') }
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
    await prisma.blockedIdentity.create({ data: { kind: 'google', valueHmac: identityHmac('google', blocked), name: RUN } })
    const before = await prisma.user.count()

    await expect(signInWithIdentity({ provider: 'google', sub: blocked })).resolves.toEqual({ kind: 'blocked' })
    expect(await prisma.user.count()).toBe(before)
  })

  it("refuses a new sub carrying Rae's blocked email", async () => {
    await expect(
      signInWithIdentity({ provider: 'google', sub: sub('rae-again'), email: 'Rae@Example.com', emailVerified: true })
    ).resolves.toEqual({ kind: 'blocked' })
  })
})

describe('unverified email claims (database)', () => {
  it("lets an unverified claim of Rae's email through as an ordinary new user, storing no email", async () => {
    const result = await signInWithIdentity({ provider: 'google', sub: sub('mallory'), email: 'rae@example.com', emailVerified: false })
    expect(result.kind).toBe('user')
    const user = await prisma.user.findUniqueOrThrow({
      where: { id: (result as { userId: string }).userId },
      include: { accounts: true },
    })
    expect(user.email).toBeNull()
    expect(user.accounts.map((a) => a.email)).toEqual([null])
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
