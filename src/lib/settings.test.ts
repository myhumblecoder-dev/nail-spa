import { describe, it, expect, vi, beforeEach } from 'vitest'
import { Prisma } from '@prisma/client'
import { getSettings, getSettingsCached, lockSettings, ownerSettingsDto, updateSettings, validateSettingsPatch } from './settings'
import { prisma } from '@/lib/db'

vi.mock('@/lib/db', () => ({
  prisma: {
    $transaction: vi.fn(),
    $queryRaw: vi.fn(),
    settings: { upsert: vi.fn(), update: vi.fn(), findUniqueOrThrow: vi.fn() },
    service: { findMany: vi.fn() },
  },
}))

const uniqueViolation = () =>
  new Prisma.PrismaClientKnownRequestError('Unique constraint failed on the fields: (`id`)', {
    code: 'P2002',
    clientVersion: 'test',
  })

const mockPrisma = vi.mocked(prisma, true)

describe('getSettings', () => {
  beforeEach(() => vi.resetAllMocks())

  it('reads row 1, creating it with the public studio name if it is missing', async () => {
    const row = { id: 1, timezone: 'America/New_York' }
    mockPrisma.settings.upsert.mockResolvedValue(row as never)

    await expect(getSettings()).resolves.toBe(row)
    // An upsert rather than find-then-create: two first requests racing on a
    // fresh database must not both try to insert id 1.
    expect(mockPrisma.settings.upsert).toHaveBeenCalledWith({
      where: { id: 1 },
      create: { id: 1, studioName: 'Yo Candy Nails' },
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
      create: { id: 1, studioName: 'Yo Candy Nails' },
      update: {},
    })
  })
})

// ---- Owner edits (S9.4) -------------------------------------------------------

const current = {
  id: 1,
  studioName: 'Nail Spa',
  ownerName: 'Yoyo',
  timezone: 'America/New_York',
  secretPhrase: 'babycakes',
  dayStartMinute: 540,
  dayEndMinute: 840,
  slotStepMinutes: 30,
  bookingWindowDays: 28,
  maxUpcoming: 1,
  noShowLimit: 2,
  inviteTtlDays: 7,
  requestTimeoutHours: 48,
  termsVersion: 3,
  studioTerms: 'Cancel by the day before.',
  venmoHandle: 'yoyo-nails',
  address: '123 Example Lane',
  addressNote: null,
  updatedAt: new Date('2026-11-01T00:00:00Z'),
}
// The longest active service is 90 minutes.
const durations = [60, 45, 90]
const check = (body: unknown) => validateSettingsPatch(body, current as never, durations)

describe('validateSettingsPatch', () => {
  it.each([
    ['start after end', { dayStartMinute: 840, dayEndMinute: 540 }],
    ['start equal to end', { dayStartMinute: 600, dayEndMinute: 600 }],
    ['an end before the current start', { dayEndMinute: 500 }],
    ['a day shorter than an active service (no dead-end menu)', { dayStartMinute: 540, dayEndMinute: 600 }],
    ['hours off the quarter hour', { dayStartMinute: 545 }],
    ['an end after midnight', { dayEndMinute: 1445 }],
    ['a negative start', { dayStartMinute: -15 }],
    ['a step of 0', { slotStepMinutes: 0 }],
    ['a negative step', { slotStepMinutes: -30 }],
    ['a step of 45', { slotStepMinutes: 45 }],
    ['a window of 0 days', { bookingWindowDays: 0 }],
    ['a window of 91 days', { bookingWindowDays: 91 }],
    ['maxUpcoming 0', { maxUpcoming: 0 }],
    ['maxUpcoming 4', { maxUpcoming: 4 }],
    ['noShowLimit 0', { noShowLimit: 0 }],
    ['noShowLimit 6', { noShowLimit: 6 }],
    ['inviteTtlDays 0', { inviteTtlDays: 0 }],
    ['inviteTtlDays 31', { inviteTtlDays: 31 }],
    ['requestTimeoutHours 0', { requestTimeoutHours: 0 }],
    ['requestTimeoutHours 169', { requestTimeoutHours: 169 }],
    ['a fractional number', { bookingWindowDays: 1.5 }],
    ['a number as a string', { bookingWindowDays: '28' }],
    ['a phrase of 2 characters', { secretPhrase: ' ab ' }],
    ['a phrase of 61 characters', { secretPhrase: 'x'.repeat(61) }],
    ['an empty studio name', { studioName: '   ' }],
    ['an empty owner name', { ownerName: '' }],
    ['blank studio terms (owner ruling)', { studioTerms: '  \n ' }],
    ['a Venmo handle with spaces', { venmoHandle: 'yoyo nails' }],
    ['a different time zone (fixed in v1)', { timezone: 'America/Chicago' }],
    ['termsVersion (bumped only by a terms change)', { termsVersion: 9 }],
    ['an unknown field', { colour: 'pink' }],
    ['an empty body', {}],
    ['not an object', 'hours please'],
    ['null', null],
  ])('refuses %s', (_name, body) => {
    expect(check(body)).toMatchObject({ ok: false })
  })

  it('accepts new hours that still fit the longest active service', () => {
    expect(check({ dayStartMinute: 600, dayEndMinute: 690 })).toEqual({
      ok: true,
      data: { dayStartMinute: 600, dayEndMinute: 690 },
    })
  })

  it('accepts a new start alone, checked against the current end', () => {
    expect(check({ dayStartMinute: 480 })).toEqual({ ok: true, data: { dayStartMinute: 480 } })
  })

  it('accepts any length of day when no service is active', () => {
    expect(validateSettingsPatch({ dayEndMinute: 555 }, current as never, [])).toMatchObject({ ok: true })
  })

  it.each([[15], [30], [60]])('accepts a step of %i', (slotStepMinutes) => {
    expect(check({ slotStepMinutes })).toEqual({ ok: true, data: { slotStepMinutes } })
  })

  it('accepts the bounds of every number', () => {
    for (const body of [
      { bookingWindowDays: 1, maxUpcoming: 1, noShowLimit: 1, inviteTtlDays: 1, requestTimeoutHours: 1 },
      { bookingWindowDays: 90, maxUpcoming: 3, noShowLimit: 5, inviteTtlDays: 30, requestTimeoutHours: 168 },
    ]) {
      expect(check(body)).toEqual({ ok: true, data: body })
    }
  })

  it('trims the phrase, names and address, and clears empty optional text to null', () => {
    expect(
      check({ secretPhrase: '  cupcake  ', studioName: ' Yoyo Nails ', ownerName: ' Yoyo ', address: '  ', addressNote: '' }),
    ).toEqual({
      ok: true,
      data: { secretPhrase: 'cupcake', studioName: 'Yoyo Nails', ownerName: 'Yoyo', address: null, addressNote: null },
    })
  })

  it('takes a Venmo handle with or without the @, and null clears it', () => {
    expect(check({ venmoHandle: '@Yoyo-Nails_2' })).toEqual({ ok: true, data: { venmoHandle: 'Yoyo-Nails_2' } })
    expect(check({ venmoHandle: null })).toEqual({ ok: true, data: { venmoHandle: null } })
    expect(check({ venmoHandle: ' ' })).toEqual({ ok: true, data: { venmoHandle: null } })
  })

  it('accepts the current time zone sent back unchanged, and writes nothing for it', () => {
    expect(check({ timezone: 'America/New_York', maxUpcoming: 2 })).toEqual({ ok: true, data: { maxUpcoming: 2 } })
  })

  it('bumps termsVersion in the same write when the studio terms change (ADR 0034)', () => {
    expect(check({ studioTerms: 'Cancel 48 hours ahead.' })).toEqual({
      ok: true,
      data: { studioTerms: 'Cancel 48 hours ahead.', termsVersion: { increment: 1 } },
    })
  })

  it('does not bump termsVersion when the same terms are saved again', () => {
    expect(check({ studioTerms: 'Cancel by the day before.', maxUpcoming: 2 })).toEqual({
      ok: true,
      data: { studioTerms: 'Cancel by the day before.', maxUpcoming: 2 },
    })
  })

  it('says why in a message Yoyo can read', () => {
    const result = check({ dayStartMinute: 840, dayEndMinute: 540 })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.message).toMatch(/close|open/i)
  })
})

// A transaction client separate from `prisma`, so a test can tell a read or
// write made inside the locked transaction from one made outside it.
const tx = {
  $queryRaw: vi.fn(),
  settings: { upsert: vi.fn(), update: vi.fn(), findUniqueOrThrow: vi.fn() },
  service: { findMany: vi.fn() },
}

describe('lockSettings', () => {
  beforeEach(() => vi.resetAllMocks())

  it('makes sure row 1 exists, locks it FOR UPDATE, then reads it under the lock', async () => {
    tx.settings.findUniqueOrThrow.mockResolvedValue(current)
    await expect(lockSettings(tx as never)).resolves.toBe(current)

    // A missing row gets the public name; an existing row is never touched.
    expect(tx.settings.upsert).toHaveBeenCalledWith({
      where: { id: 1 },
      create: { id: 1, studioName: 'Yo Candy Nails' },
      update: {},
    })
    const [strings] = tx.$queryRaw.mock.calls[0] as [TemplateStringsArray]
    expect(strings.join('?')).toMatch(/SELECT .* FROM "Settings" WHERE "id" = 1 FOR UPDATE/)
    expect(tx.settings.upsert.mock.invocationCallOrder[0]).toBeLessThan(tx.$queryRaw.mock.invocationCallOrder[0])
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(tx.settings.findUniqueOrThrow.mock.invocationCallOrder[0])
  })
})

describe('updateSettings', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mockPrisma.$transaction.mockImplementation(((fn: (t: typeof tx) => unknown) => fn(tx)) as never)
    tx.settings.findUniqueOrThrow.mockResolvedValue(current)
  })

  it('checks against the row read under the lock, and writes in the same transaction', async () => {
    tx.service.findMany.mockResolvedValue([{ durationMinutes: 60 }, { durationMinutes: 90 }])
    const saved = { ...current, studioTerms: 'New', termsVersion: 4 }
    tx.settings.update.mockResolvedValue(saved)

    await expect(updateSettings({ studioTerms: 'New' })).resolves.toEqual({ ok: true, settings: saved })
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(tx.service.findMany.mock.invocationCallOrder[0])
    expect(tx.service.findMany).toHaveBeenCalledWith({ where: { active: true }, select: { durationMinutes: true } })
    expect(tx.settings.update).toHaveBeenCalledWith({
      where: { id: 1 },
      data: { studioTerms: 'New', termsVersion: { increment: 1 } },
    })
    // Nothing read or written outside the transaction.
    expect(mockPrisma.settings.upsert).not.toHaveBeenCalled()
    expect(mockPrisma.settings.update).not.toHaveBeenCalled()
  })

  it('compares the terms with the locked row, so text another PATCH already saved does not bump again', async () => {
    tx.settings.findUniqueOrThrow.mockResolvedValue({ ...current, studioTerms: 'New', termsVersion: 4 })
    tx.service.findMany.mockResolvedValue([])
    tx.settings.update.mockResolvedValue({ ...current, studioTerms: 'New', termsVersion: 4 })

    await updateSettings({ studioTerms: 'New' })
    expect(tx.settings.update).toHaveBeenCalledWith({ where: { id: 1 }, data: { studioTerms: 'New' } })
  })

  it('writes nothing when the patch is refused', async () => {
    tx.service.findMany.mockResolvedValue([{ durationMinutes: 90 }])

    await expect(updateSettings({ dayStartMinute: 840, dayEndMinute: 540 })).resolves.toMatchObject({ ok: false })
    expect(tx.settings.update).not.toHaveBeenCalled()
  })
})

describe('ownerSettingsDto', () => {
  it('is every field Yoyo edits or needs to see, phrase and address included, named one by one', () => {
    expect(ownerSettingsDto({ ...current, somethingNew: 'x' } as never)).toEqual({
      studioName: 'Nail Spa',
      ownerName: 'Yoyo',
      timezone: 'America/New_York',
      secretPhrase: 'babycakes',
      dayStartMinute: 540,
      dayEndMinute: 840,
      slotStepMinutes: 30,
      bookingWindowDays: 28,
      maxUpcoming: 1,
      noShowLimit: 2,
      inviteTtlDays: 7,
      requestTimeoutHours: 48,
      termsVersion: 3,
      studioTerms: 'Cancel by the day before.',
      venmoHandle: 'yoyo-nails',
      address: '123 Example Lane',
      addressNote: null,
      updatedAt: '2026-11-01T00:00:00.000Z',
    })
  })
})
