/**
 * acceptTerms against the local Docker Postgres (`pnpm test:db`): the WHERE
 * clause, not application code, keeps the first acceptance time, so it has to
 * be proven against a real database under real concurrency. In SQL
 * `termsVersion <> 2` is not true for a NULL, which is why the clause also
 * names NULL; this pins that too.
 *
 * The database is shared with other work, so the rows here carry a per-run id
 * and only those are removed; no seeded row is changed.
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
const { acceptTerms } = await import('@/lib/terms')

const RUN = `dbtest-terms-${process.pid}-${Date.now()}`
const RACERS = 12
const at = (minute: number) => new Date(Date.UTC(2026, 11, 1, 15, minute))

async function freshUser(name: string, termsVersion: number | null, termsAcceptedAt: Date | null = null) {
  return prisma.user.create({ data: { id: `${RUN}-${name}`, termsVersion, termsAcceptedAt } })
}

async function row(id: string) {
  return prisma.user.findUniqueOrThrow({ where: { id }, select: { termsVersion: true, termsAcceptedAt: true } })
}

beforeAll(() => assertLocalDatabase(process.env.DATABASE_URL))
afterAll(async () => {
  await prisma.user.deleteMany({ where: { id: { startsWith: RUN } } })
  await prisma.$disconnect()
})

describe('acceptTerms (Postgres)', () => {
  it('records a first acceptance (termsVersion NULL)', async () => {
    const u = await freshUser('first', null)

    expect(await acceptTerms(u.id, 1, at(0))).toBe(true)
    expect(await row(u.id)).toEqual({ termsVersion: 1, termsAcceptedAt: at(0) })
  })

  it('records a re-acceptance of a newer version', async () => {
    const u = await freshUser('newer', 1, at(0))

    expect(await acceptTerms(u.id, 2, at(5))).toBe(true)
    expect(await row(u.id)).toEqual({ termsVersion: 2, termsAcceptedAt: at(5) })
  })

  it('leaves the first time alone when the same version is accepted again', async () => {
    const u = await freshUser('repeat', 2, at(0))

    expect(await acceptTerms(u.id, 2, at(9))).toBe(false)
    expect(await row(u.id)).toEqual({ termsVersion: 2, termsAcceptedAt: at(0) })
  })

  it(`exactly one of ${RACERS} concurrent accepts writes, and the time is never overwritten`, async () => {
    const u = await freshUser('race', 1, at(0))

    const wrote = await Promise.all(Array.from({ length: RACERS }, (_, i) => acceptTerms(u.id, 2, at(i + 1))))

    expect(wrote.filter(Boolean)).toHaveLength(1)
    const winner = wrote.indexOf(true)
    expect(await row(u.id)).toEqual({ termsVersion: 2, termsAcceptedAt: at(winner + 1) })
  })
})
