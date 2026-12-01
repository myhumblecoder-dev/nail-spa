import { describe, it, expect, vi, beforeEach } from 'vitest'
import { Prisma } from '@prisma/client'
import { getSettings, getSettingsCached } from './settings'
import { prisma } from '@/lib/db'

vi.mock('@/lib/db', () => ({
  prisma: { settings: { upsert: vi.fn(), findUniqueOrThrow: vi.fn() } },
}))

const uniqueViolation = () =>
  new Prisma.PrismaClientKnownRequestError('Unique constraint failed on the fields: (`id`)', {
    code: 'P2002',
    clientVersion: 'test',
  })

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

describe('getSettings on a fresh database', () => {
  beforeEach(() => vi.resetAllMocks())

  // Postgres runs INSERT … ON CONFLICT for the upsert only when Prisma can use
  // it; two first requests can still both try the insert and one loses on the
  // primary key. The loser reads the row the winner created.
  it('re-reads the row when a concurrent first request created it', async () => {
    const row = { id: 1, termsVersion: 1 }
    mockPrisma.settings.upsert.mockRejectedValue(uniqueViolation())
    mockPrisma.settings.findUniqueOrThrow.mockResolvedValue(row as never)

    await expect(getSettings()).resolves.toBe(row)
    expect(mockPrisma.settings.findUniqueOrThrow).toHaveBeenCalledWith({ where: { id: 1 } })
  })

  it('rethrows any other failure', async () => {
    const boom = new Error('connection refused')
    mockPrisma.settings.upsert.mockRejectedValue(boom)

    await expect(getSettings()).rejects.toBe(boom)
    expect(mockPrisma.settings.findUniqueOrThrow).not.toHaveBeenCalled()
  })
})

describe('getSettingsCached', () => {
  beforeEach(() => vi.resetAllMocks())

  // React's cache() memoises only inside a server request; outside one it must
  // still read through to the same row as getSettings.
  it('reads the same settings row as getSettings', async () => {
    const row = { id: 1, studioName: 'Nail Spa' }
    mockPrisma.settings.upsert.mockResolvedValue(row as never)

    await expect(getSettingsCached()).resolves.toBe(row)
    expect(mockPrisma.settings.upsert).toHaveBeenCalledWith({
      where: { id: 1 },
      create: { id: 1 },
      update: {},
    })
  })
})
