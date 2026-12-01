import { describe, it, expect, vi, beforeEach } from 'vitest'
import { GET, PATCH } from './route'
import { prisma } from '@/lib/db'
import { authenticate } from '@/lib/apiAuth'

vi.mock('@/lib/db', () => ({
  prisma: {
    $transaction: vi.fn(),
    $queryRaw: vi.fn(),
    settings: { upsert: vi.fn(), update: vi.fn(), findUniqueOrThrow: vi.fn() },
    service: { findMany: vi.fn() },
  },
}))
vi.mock('@/lib/apiAuth', () => ({ authenticate: vi.fn() }))

const mockPrisma = vi.mocked(prisma, true)
const mockAuthenticate = vi.mocked(authenticate)

const verified = new Date('2026-11-01T00:00:00Z')
const yoyo = { id: 'persona_owner', role: 'OWNER', status: 'ACTIVE', phoneVerifiedAt: verified, termsVersion: 1 }
const kara = { ...yoyo, id: 'persona_l1', role: 'CLIENT' }

const row = {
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
  termsVersion: 1,
  studioTerms: 'Old terms',
  venmoHandle: 'yoyo-nails',
  address: '123 Example Lane, Springfield',
  addressNote: 'Side door',
  updatedAt: new Date('2026-11-01T00:00:00Z'),
}

const req = (method: string, body?: unknown) =>
  new Request('http://localhost:3000/api/v1/owner/settings', {
    method,
    headers: { authorization: 'Bearer t', 'content-type': 'application/json' },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  })

beforeEach(() => {
  vi.resetAllMocks()
  mockPrisma.settings.upsert.mockResolvedValue(row as never)
  mockPrisma.settings.findUniqueOrThrow.mockResolvedValue(row as never)
  mockPrisma.$transaction.mockImplementation(((fn: (t: typeof prisma) => unknown) => fn(prisma)) as never)
  mockPrisma.service.findMany.mockResolvedValue([{ durationMinutes: 60 }, { durationMinutes: 90 }] as never)
  mockAuthenticate.mockResolvedValue({ user: yoyo, via: 'bearer' } as never)
})

describe('owner settings: who may', () => {
  it.each([
    ['GET', () => GET(req('GET'))],
    ['PATCH', () => PATCH(req('PATCH', { maxUpcoming: 2 }))],
  ])('%s is 401 signed out, 403 for a client, and 403 for Yoyo herself until she accepts new terms', async (_m, call) => {
    mockAuthenticate.mockResolvedValue(null)
    expect((await call()).status).toBe(401)

    mockAuthenticate.mockResolvedValue({ user: kara, via: 'bearer' } as never)
    const client = await call()
    expect(client.status).toBe(403)
    const text = await client.text()
    expect(text).not.toContain('babycakes')
    expect(text).not.toContain('Example Lane')

    mockAuthenticate.mockResolvedValue({ user: yoyo, via: 'bearer' } as never)
    mockPrisma.settings.upsert.mockResolvedValue({ ...row, termsVersion: 2 } as never)
    expect((await call()).status).toBe(403)

    expect(mockPrisma.settings.update).not.toHaveBeenCalled()
  })
})

describe('GET /api/v1/owner/settings', () => {
  it('is the whole settings row for Yoyo, phrase and address included, never cached', async () => {
    const res = await GET(req('GET'))
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    const { settings } = await res.json()
    expect(settings).toMatchObject({ secretPhrase: 'babycakes', address: '123 Example Lane, Springfield', termsVersion: 1 })
    expect(settings).not.toHaveProperty('id')
  })
})

describe('PATCH /api/v1/owner/settings', () => {
  it('saves new hours and answers with the saved settings', async () => {
    mockPrisma.settings.update.mockResolvedValue({ ...row, dayStartMinute: 600, dayEndMinute: 780 } as never)
    const res = await PATCH(req('PATCH', { dayStartMinute: 600, dayEndMinute: 780 }))
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect((await res.json()).settings).toMatchObject({ dayStartMinute: 600, dayEndMinute: 780 })
    expect(mockPrisma.settings.update).toHaveBeenCalledWith({ where: { id: 1 }, data: { dayStartMinute: 600, dayEndMinute: 780 } })
  })

  it('Scenario: Invalid hours: 840 to 540 is 400 invalid_settings, and nothing is written', async () => {
    const res = await PATCH(req('PATCH', { dayStartMinute: 840, dayEndMinute: 540 }))
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error).toBe('invalid_settings')
    expect(typeof body.message).toBe('string')
    expect(mockPrisma.settings.update).not.toHaveBeenCalled()
  })

  it.each([
    ['a zero step', { slotStepMinutes: 0 }],
    ['a day shorter than the 90-minute service', { dayEndMinute: 600 }],
    ['termsVersion set by hand', { termsVersion: 7 }],
    ['blank studio terms', { studioTerms: '   ' }],
  ])('refuses %s with 400 invalid_settings', async (_name, body) => {
    const res = await PATCH(req('PATCH', body))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('invalid_settings')
    expect(mockPrisma.settings.update).not.toHaveBeenCalled()
  })

  it('refuses a body that is not JSON', async () => {
    const res = await PATCH(req('PATCH', '{not json'))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('invalid_settings')
  })

  it('Scenario: New studio terms bump the version in the same write', async () => {
    mockPrisma.settings.update.mockResolvedValue({ ...row, studioTerms: 'New terms', termsVersion: 2 } as never)
    const res = await PATCH(req('PATCH', { studioTerms: 'New terms' }))
    expect(res.status).toBe(200)
    expect((await res.json()).settings).toMatchObject({ studioTerms: 'New terms', termsVersion: 2 })
    expect(mockPrisma.settings.update).toHaveBeenCalledWith({
      where: { id: 1 },
      data: { studioTerms: 'New terms', termsVersion: { increment: 1 } },
    })
  })
})
