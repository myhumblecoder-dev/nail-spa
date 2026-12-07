/**
 * Device registration against the local Docker Postgres (`pnpm test:db`):
 * the unique index on `DeviceToken.token`, not application code, is what
 * makes a token belong to one person, so "phone wins" is proven on a real
 * database. Users and tokens are made per run and removed after.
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
const { registerDeviceToken, unregisterDeviceToken } = await import('@/lib/devices')

const RUN = `dbtest-dev-${process.pid}-${Date.now()}`
const MIA = `${RUN}-mia`
const KARA = `${RUN}-kara`
// Hex like a real token, and unique per run.
const TOKEN = Buffer.from(RUN).toString('hex').padEnd(64, '0').slice(0, 64)

beforeAll(async () => {
  assertLocalDatabase(process.env.DATABASE_URL)
  await prisma.user.createMany({
    data: [
      { id: MIA, role: 'CLIENT', status: 'ACTIVE', name: 'DB Mia', depth: 1 },
      { id: KARA, role: 'CLIENT', status: 'ACTIVE', name: 'DB Kara', depth: 1 },
    ],
  })
})
afterAll(async () => {
  // Cascades to their device tokens.
  await prisma.user.deleteMany({ where: { id: { in: [MIA, KARA] } } })
  await prisma.$disconnect()
})

describe('device tokens (Postgres)', () => {
  it('stores apnsEnv, and a token registered by Mia then Kara belongs to Kara only, with her environment', async () => {
    await registerDeviceToken(MIA, TOKEN, 'sandbox')
    expect(await prisma.deviceToken.findMany({ where: { token: TOKEN } })).toEqual([
      expect.objectContaining({ userId: MIA, apnsEnv: 'sandbox' }),
    ])

    await registerDeviceToken(KARA, TOKEN, 'production')
    expect(await prisma.deviceToken.findMany({ where: { token: TOKEN } })).toEqual([
      expect.objectContaining({ userId: KARA, apnsEnv: 'production' }),
    ])
  })

  it('Mia can no longer unregister it; Kara can', async () => {
    expect(await unregisterDeviceToken(MIA, TOKEN)).toBe(0)
    expect(await prisma.deviceToken.count({ where: { token: TOKEN } })).toBe(1)

    expect(await unregisterDeviceToken(KARA, TOKEN)).toBe(1)
    expect(await prisma.deviceToken.count({ where: { token: TOKEN } })).toBe(0)
  })
})
