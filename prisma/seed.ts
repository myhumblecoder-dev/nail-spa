/**
 * `pnpm db:seed`. A stub until S2.3 fills in the personas, menu, invite tree
 * and bookings (docs/architecture.md §14.4). The localhost guard is real
 * already, so nothing that grows here can ever reach a remote database.
 */
import { config } from 'dotenv'
import { assertLocalDatabase } from '../src/lib/localDbGuard'

// The same order as prisma.config.ts; an inline DATABASE_URL still wins.
config({ path: '.env.local', quiet: true })
config({ path: '.env', quiet: true })

try {
  assertLocalDatabase(process.env.DATABASE_URL, 'db:seed')
} catch (error) {
  console.error((error as Error).message)
  process.exit(1)
}

console.log('db:seed: nothing to seed yet (S2.3 adds the personas).')
