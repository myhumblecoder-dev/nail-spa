import { describe, it, expect, vi, beforeEach } from 'vitest'
import { getSettings } from './settings'
import { prisma } from '@/lib/db'

vi.mock('@/lib/db', () => ({
  prisma: { settings: { upsert: vi.fn() } },
}))

const mockPrisma = vi.mocked(prisma, true)

describe('getSettings', () => {
  beforeEach(() => vi.resetAllMocks())

  it('reads row 1, creating it with the schema defaults if it is missing', async () => {
    const row = { id: 1, timezone: 'America/New_York' }
    mockPrisma.settings.upsert.mockResolvedValue(row as never)

    await expect(getSettings()).resolves.toBe(row)
    // An upsert rather than find-then-create: two first requests racing on a
    // fresh database must not both try to insert id 1.
    expect(mockPrisma.settings.upsert).toHaveBeenCalledWith({
      where: { id: 1 },
      create: { id: 1 },
      update: {},
    })
  })
})
