/**
 * `pnpm test:db` holds one lock on its database for the whole run (issue #105),
 * so a second run against the same database waits instead of demoting the
 * other run's owner or deleting its rows mid-test.
 */
import { afterAll, beforeAll, expect, it } from 'vitest'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { config } from 'dotenv'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
config({ path: join(root, '.env.local'), quiet: true })
config({ path: join(root, '.env'), quiet: true })

const { prisma } = await import('@/lib/db')
const { assertLocalDatabase } = await import('@/lib/localDbGuard')
const { DB_TEST_RUN_LOCK } = await import('@/lib/dbTestLock')

beforeAll(() => {
  assertLocalDatabase(process.env.DATABASE_URL)
})
afterAll(async () => {
  await prisma.$disconnect()
})

it('is held by this run: no other session can take it', async () => {
  const locked = await prisma.$transaction(async (tx) => {
    const [row] = await tx.$queryRaw<{ locked: boolean }[]>`SELECT pg_try_advisory_xact_lock(${DB_TEST_RUN_LOCK}) AS locked`
    return row.locked
  })
  expect(locked).toBe(false)
})
