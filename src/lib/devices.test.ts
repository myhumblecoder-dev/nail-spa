import { describe, it, expect, vi, beforeEach } from 'vitest'
import { registerDeviceToken, unregisterDeviceToken, listDeviceTokens, isApnsEnv } from './devices'
import { prisma } from '@/lib/db'
import { lockLiveUser } from '@/lib/liveUser'

vi.mock('@/lib/db', () => ({
  prisma: {
    $transaction: vi.fn(),
    deviceToken: { upsert: vi.fn(), deleteMany: vi.fn(), findMany: vi.fn() },
  },
}))
// The share-locked liveness check is proven on Postgres (src/lib/deletion.db.test.ts).
vi.mock('@/lib/liveUser', () => ({ lockLiveUser: vi.fn() }))

const mockPrisma = vi.mocked(prisma, true)

describe('registerDeviceToken', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.mocked(prisma.$transaction).mockImplementation((async (fn: (tx: typeof prisma) => unknown) => fn(prisma)) as never)
    vi.mocked(lockLiveUser).mockResolvedValue(true)
  })

  it('upserts so a relaunch reissuing the same token is not a collision', async () => {
    await registerDeviceToken('user-1', 'tok', 'production')

    expect(mockPrisma.deviceToken.upsert).toHaveBeenCalledWith({
      where: { token: 'tok' },
      create: { token: 'tok', userId: 'user-1', platform: 'ios', apnsEnv: 'production' },
      update: { userId: 'user-1', platform: 'ios', apnsEnv: 'production' },
    })
  })

  it('stores the APNs environment the app reported, so the send picks the matching host (S11.1)', async () => {
    await registerDeviceToken('user-1', 'tok', 'sandbox')

    expect(mockPrisma.deviceToken.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ apnsEnv: 'sandbox' }),
        update: expect.objectContaining({ apnsEnv: 'sandbox' }),
      })
    )
  })

  it('registers nothing for a deleted account, checked under the user lock (review of PR #132)', async () => {
    vi.mocked(lockLiveUser).mockResolvedValue(false)
    await expect(registerDeviceToken('user-1', 'tok', 'sandbox')).resolves.toBeNull()
    expect(lockLiveUser).toHaveBeenCalledWith(prisma, 'user-1')
    expect(mockPrisma.deviceToken.upsert).not.toHaveBeenCalled()
  })

  it('rebinds a device that signs into a different account', async () => {
    // "Phone wins": whoever proves control of the device receives its notifications.
    await registerDeviceToken('user-2', 'tok', 'sandbox')

    expect(mockPrisma.deviceToken.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ update: { userId: 'user-2', platform: 'ios', apnsEnv: 'sandbox' } })
    )
  })
})

describe('unregisterDeviceToken', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.mocked(prisma.$transaction).mockImplementation((async (fn: (tx: typeof prisma) => unknown) => fn(prisma)) as never)
    vi.mocked(lockLiveUser).mockResolvedValue(true)
  })

  it('reports how many rows went away', async () => {
    mockPrisma.deviceToken.deleteMany.mockResolvedValue({ count: 1 } as never)

    await expect(unregisterDeviceToken('user-1', 'tok')).resolves.toBe(1)
  })

  it('deletes only the caller\'s own token: knowing a token never unregisters someone else (S11.1)', async () => {
    mockPrisma.deviceToken.deleteMany.mockResolvedValue({ count: 0 } as never)

    await unregisterDeviceToken('user-1', 'tok')

    expect(mockPrisma.deviceToken.deleteMany).toHaveBeenCalledWith({ where: { token: 'tok', userId: 'user-1' } })
  })

  it('returns 0 for an unknown token rather than throwing', async () => {
    mockPrisma.deviceToken.deleteMany.mockResolvedValue({ count: 0 } as never)

    await expect(unregisterDeviceToken('user-1', 'gone')).resolves.toBe(0)
  })
})

describe('listDeviceTokens', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.mocked(prisma.$transaction).mockImplementation((async (fn: (tx: typeof prisma) => unknown) => fn(prisma)) as never)
    vi.mocked(lockLiveUser).mockResolvedValue(true)
  })

  it('scopes to the user', async () => {
    mockPrisma.deviceToken.findMany.mockResolvedValue([] as never)

    await listDeviceTokens('user-1')

    expect(mockPrisma.deviceToken.findMany).toHaveBeenCalledWith({ where: { userId: 'user-1' } })
  })
})

describe('isApnsEnv', () => {
  it('accepts exactly the two APNs environments', () => {
    expect(isApnsEnv('sandbox')).toBe(true)
    expect(isApnsEnv('production')).toBe(true)
    for (const v of ['development', 'Sandbox', '', undefined, null, 1]) expect(isApnsEnv(v)).toBe(false)
  })
})
