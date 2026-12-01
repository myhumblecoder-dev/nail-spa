import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createService, listMenu, OWNER_SERVICE_SELECT, updateService, validateNewService, validateServicePatch } from './menu'
import { prisma } from '@/lib/db'

vi.mock('@/lib/db', () => ({
  prisma: {
    $transaction: vi.fn(),
    $queryRaw: vi.fn(),
    settings: { upsert: vi.fn(), findUniqueOrThrow: vi.fn() },
    service: { findMany: vi.fn(), findUnique: vi.fn(), aggregate: vi.fn(), create: vi.fn(), update: vi.fn() },
  },
}))

const mockPrisma = vi.mocked(prisma, true)

// 9:00–14:00: a 300-minute day.
const day = { dayStartMinute: 540, dayEndMinute: 840 }
const gel = { id: 'svc_gel', name: 'Gel manicure', priceCents: 4500, durationMinutes: 60, active: true, sortOrder: 0 }

describe('validateNewService', () => {
  it('takes name, price and duration, trimming the name and defaulting to active', () => {
    expect(validateNewService({ name: ' Nail art ', priceCents: 1500, durationMinutes: 30 }, day)).toEqual({
      ok: true,
      data: { name: 'Nail art', priceCents: 1500, durationMinutes: 30, active: true },
    })
  })

  it('keeps an explicit active flag and sortOrder', () => {
    expect(
      validateNewService({ name: 'Soak-off', priceCents: 0, durationMinutes: 15, active: false, sortOrder: 7 }, day),
    ).toEqual({ ok: true, data: { name: 'Soak-off', priceCents: 0, durationMinutes: 15, active: false, sortOrder: 7 } })
  })

  it('accepts a service exactly as long as the day', () => {
    expect(validateNewService({ name: 'Full day', priceCents: 100, durationMinutes: 300 }, day)).toMatchObject({ ok: true })
  })

  it.each([
    ['no name', { priceCents: 100, durationMinutes: 30 }],
    ['a blank name', { name: '  ', priceCents: 100, durationMinutes: 30 }],
    ['a name of 61 characters', { name: 'x'.repeat(61), priceCents: 100, durationMinutes: 30 }],
    ['no price', { name: 'A', durationMinutes: 30 }],
    ['a negative price', { name: 'A', priceCents: -1, durationMinutes: 30 }],
    ['a fractional price', { name: 'A', priceCents: 10.5, durationMinutes: 30 }],
    ['no duration', { name: 'A', priceCents: 100 }],
    ['a zero duration', { name: 'A', priceCents: 100, durationMinutes: 0 }],
    ['a negative duration', { name: 'A', priceCents: 100, durationMinutes: -15 }],
    ['a duration off the quarter hour', { name: 'A', priceCents: 100, durationMinutes: 50 }],
    ['an active service longer than the day', { name: 'A', priceCents: 100, durationMinutes: 315 }],
    ['an unknown field', { name: 'A', priceCents: 100, durationMinutes: 30, id: 'svc_x' }],
    ['null', null],
  ])('refuses %s', (_name, body) => {
    expect(validateNewService(body, day)).toMatchObject({ ok: false })
  })
})

describe('validateServicePatch', () => {
  it('takes any subset of the editable fields', () => {
    expect(validateServicePatch({ priceCents: 5000 }, gel, day)).toEqual({ ok: true, data: { priceCents: 5000 } })
    expect(validateServicePatch({ active: false, sortOrder: 4, name: 'Gel' }, gel, day)).toEqual({
      ok: true,
      data: { active: false, sortOrder: 4, name: 'Gel' },
    })
  })

  it('refuses making an active service longer than the day', () => {
    expect(validateServicePatch({ durationMinutes: 315 }, gel, day)).toMatchObject({ ok: false })
  })

  it('lets an inactive service be longer than the day, but not be switched on while it is', () => {
    const long = { ...gel, active: false, durationMinutes: 360 }
    expect(validateServicePatch({ priceCents: 1 }, long, day)).toMatchObject({ ok: true })
    expect(validateServicePatch({ active: true }, long, day)).toMatchObject({ ok: false })
    expect(validateServicePatch({ active: true, durationMinutes: 90 }, long, day)).toMatchObject({ ok: true })
  })

  it.each([
    ['an empty body', {}],
    ['a zero duration', { durationMinutes: 0 }],
    ['a negative price', { priceCents: -100 }],
    ['active as a string', { active: 'no' }],
    ['a delete by another name', { deleted: true }],
  ])('refuses %s', (_name, body) => {
    expect(validateServicePatch(body, gel, day)).toMatchObject({ ok: false })
  })
})

describe('menu I/O', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    // The transaction client is the same mock: what matters is the lock order.
    mockPrisma.$transaction.mockImplementation(((fn: (t: typeof prisma) => unknown) => fn(prisma)) as never)
    mockPrisma.settings.findUniqueOrThrow.mockResolvedValue({ termsVersion: 1, ...day } as never)
  })

  const lockedFirst = (write: { mock: { invocationCallOrder: number[] } }) => {
    const [strings] = mockPrisma.$queryRaw.mock.calls[0] as unknown as [TemplateStringsArray]
    expect(strings.join('?')).toMatch(/FROM "Settings" WHERE "id" = 1 FOR UPDATE/)
    expect(mockPrisma.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(write.mock.invocationCallOrder[0])
  }

  it('checks a new service against the hours read under the Settings lock, in one transaction', async () => {
    mockPrisma.settings.findUniqueOrThrow.mockResolvedValue({ dayStartMinute: 540, dayEndMinute: 600 } as never)
    await expect(createService({ name: 'Full set', priceCents: 1, durationMinutes: 90 })).resolves.toMatchObject({
      ok: false,
      error: 'invalid_service',
    })
    expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1)
    expect(mockPrisma.service.create).not.toHaveBeenCalled()
  })

  it('checks a service edit against the hours read under the Settings lock', async () => {
    mockPrisma.settings.findUniqueOrThrow.mockResolvedValue({ dayStartMinute: 540, dayEndMinute: 600 } as never)
    mockPrisma.service.findUnique.mockResolvedValue(gel as never)
    await expect(updateService('svc_gel', { durationMinutes: 90 })).resolves.toMatchObject({ ok: false })
    expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1)
    expect(mockPrisma.service.update).not.toHaveBeenCalled()
  })

  it('lists every service, inactive too, in the menu order', async () => {
    mockPrisma.service.findMany.mockResolvedValue([gel] as never)
    await expect(listMenu()).resolves.toEqual([gel])
    expect(mockPrisma.service.findMany).toHaveBeenCalledWith({
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      select: OWNER_SERVICE_SELECT,
    })
  })

  it('adds a new service at the end of the menu when no sortOrder is given', async () => {
    mockPrisma.service.aggregate.mockResolvedValue({ _max: { sortOrder: 3 } } as never)
    mockPrisma.service.create.mockResolvedValue({ ...gel, id: 'svc_new', name: 'Nail art', sortOrder: 4 } as never)

    const result = await createService({ name: 'Nail art', priceCents: 1500, durationMinutes: 30 })
    expect(result).toMatchObject({ ok: true, service: { id: 'svc_new' } })
    expect(mockPrisma.service.create).toHaveBeenCalledWith({
      data: { name: 'Nail art', priceCents: 1500, durationMinutes: 30, active: true, sortOrder: 4 },
      select: OWNER_SERVICE_SELECT,
    })
    lockedFirst(mockPrisma.service.create)
  })

  it('starts an empty menu at sortOrder 0', async () => {
    mockPrisma.service.aggregate.mockResolvedValue({ _max: { sortOrder: null } } as never)
    mockPrisma.service.create.mockResolvedValue(gel as never)
    await createService({ name: 'Gel', priceCents: 1, durationMinutes: 15 })
    expect(mockPrisma.service.create.mock.calls[0][0].data).toMatchObject({ sortOrder: 0 })
  })

  it('writes nothing for a refused new service', async () => {
    await expect(createService({ name: 'A', priceCents: 1, durationMinutes: 0 })).resolves.toMatchObject({
      ok: false,
      status: 400,
      error: 'invalid_service',
    })
    expect(mockPrisma.service.create).not.toHaveBeenCalled()
  })

  it('updates only the service row: bookings keep their snapshot (ADR 0046)', async () => {
    mockPrisma.service.findUnique.mockResolvedValue(gel as never)
    mockPrisma.service.update.mockResolvedValue({ ...gel, priceCents: 5000 } as never)

    await expect(updateService('svc_gel', { priceCents: 5000 })).resolves.toEqual({
      ok: true,
      service: { ...gel, priceCents: 5000 },
    })
    expect(mockPrisma.service.update).toHaveBeenCalledWith({
      where: { id: 'svc_gel' },
      data: { priceCents: 5000 },
      select: OWNER_SERVICE_SELECT,
    })
    lockedFirst(mockPrisma.service.update)
  })

  it('is 404 for an unknown service', async () => {
    mockPrisma.service.findUnique.mockResolvedValue(null)
    await expect(updateService('svc_nope', { priceCents: 1 })).resolves.toMatchObject({
      ok: false,
      status: 404,
      error: 'not_found',
    })
    expect(mockPrisma.service.update).not.toHaveBeenCalled()
  })
})
