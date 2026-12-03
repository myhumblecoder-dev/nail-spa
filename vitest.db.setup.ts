import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { config } from 'dotenv'
import { PrismaClient } from '@prisma/client'
import { assertLocalDatabase } from './src/lib/localDbGuard'
import { holdRunLock } from './src/lib/dbTestLock'

/** `pnpm test:db` global setup: one run per database at a time (issue #105). */
export default async function setup() {
  const root = dirname(fileURLToPath(import.meta.url))
  config({ path: join(root, '.env.local'), quiet: true })
  config({ path: join(root, '.env'), quiet: true })
  assertLocalDatabase(process.env.DATABASE_URL, 'pnpm test:db')

  const prisma = new PrismaClient()
  const release = await holdRunLock(prisma, (message) => console.warn(message))
  return async () => {
    await release()
    await prisma.$disconnect()
  }
}
