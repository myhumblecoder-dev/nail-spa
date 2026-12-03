import type { PrismaClient } from '@prisma/client'

/**
 * `pnpm test:db` files share one database and change global state: the owner
 * bootstrap test demotes every owner, the seed test re-seeds. Inside one run
 * `fileParallelism: false` keeps them apart; this lock does the same between
 * runs, so a second run against the same database (another agent, a rerun
 * started too early) waits for the first instead of failing both (issue #105).
 */
export const DB_TEST_RUN_LOCK = 86_0105

// Longer than any run; if it ever lapses the run carries on unprotected.
const HOLD_MS = 30 * 60_000

/**
 * Takes the run lock, waiting for another run to finish if need be, and
 * returns its release. Held in an open transaction so the one connection that
 * owns it can't be recycled by the pool, and a crashed run frees it with its
 * connection.
 */
export async function holdRunLock(
  prisma: Pick<PrismaClient, '$transaction'>,
  log: (message: string) => void
): Promise<() => Promise<void>> {
  let release!: () => void
  const released = new Promise<void>((resolve) => (release = resolve))
  let acquired!: () => void
  let failed!: (error: unknown) => void
  const ready = new Promise<void>((resolve, reject) => {
    acquired = resolve
    failed = reject
  })

  const held = prisma
    .$transaction(
      async (tx) => {
        const [row] = await tx.$queryRaw<{ locked: boolean }[]>`SELECT pg_try_advisory_xact_lock(${DB_TEST_RUN_LOCK}) AS locked`
        if (!row.locked) {
          log('Another pnpm test:db run is using this database; waiting for it to finish. Use your own database (AGENTS.md).')
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(${DB_TEST_RUN_LOCK})`
        }
        acquired()
        await released
      },
      { timeout: HOLD_MS, maxWait: HOLD_MS }
    )
    .catch(failed)

  await ready
  return async () => {
    release()
    await held
  }
}
