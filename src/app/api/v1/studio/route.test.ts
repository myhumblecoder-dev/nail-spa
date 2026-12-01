import { describe, it, expect, vi, beforeEach } from 'vitest'
import { GET } from './route'
import { prisma } from '@/lib/db'
import { authenticate } from '@/lib/apiAuth'

vi.mock('@/lib/db', () => ({ prisma: { settings: { upsert: vi.fn() } } }))
vi.mock('@/lib/apiAuth', () => ({ authenticate: vi.fn() }))

const mockPrisma = vi.mocked(prisma, true)
const mockAuthenticate = vi.mocked(authenticate)

const member = { id: 'persona_l2', role: 'CLIENT', status: 'ACTIVE', phoneVerifiedAt: new Date('2026-11-01T00:00:00Z'), termsVersion: 1 }
const settingsRow = {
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
  termsVersion: 1,
  venmoHandle: 'yoyo-nails',
  address: '123 Example Lane',
  addressNote: 'Side door',
}

const get = () => GET(new Request('http://localhost:3000/api/v1/studio', { headers: { authorization: 'Bearer t' } }))

beforeEach(() => {
  vi.resetAllMocks()
  mockPrisma.settings.upsert.mockResolvedValue(settingsRow as never)
})

describe('GET /api/v1/studio', () => {
  it('is 401 signed_out without a session', async () => {
    mockAuthenticate.mockResolvedValue(null)
    const res = await get()
    expect(res.status).toBe(401)
    await expect(res.json()).resolves.toEqual({ error: 'signed_out' })
  })

  it('is 403 for someone signed in but not yet a member', async () => {
    mockAuthenticate.mockResolvedValue({ user: { ...member, status: 'PENDING' }, via: 'bearer' } as never)
    expect((await get()).status).toBe(403)
  })

  it('gives a member the public studio facts and nothing secret', async () => {
    mockAuthenticate.mockResolvedValue({ user: member, via: 'bearer' } as never)
    const res = await get()
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body).toEqual({
      studioName: 'Nail Spa',
      ownerName: 'Yoyo',
      timezone: 'America/New_York',
      dayStartMinute: 540,
      dayEndMinute: 840,
      slotStepMinutes: 30,
      bookingWindowDays: 28,
      venmoHandle: 'yoyo-nails',
    })
    const json = JSON.stringify(body)
    for (const secret of ['babycakes', '123 Example Lane', 'Side door']) expect(json).not.toContain(secret)
  })
})
