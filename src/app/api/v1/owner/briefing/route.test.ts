import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GET } from './route'
import { prisma } from '@/lib/db'
import { authenticate } from '@/lib/apiAuth'
import { now } from '@/lib/clock'
import { buildBriefing } from '@/lib/briefing'

vi.mock('@/lib/db', () => ({ prisma: { settings: { upsert: vi.fn() } } }))
vi.mock('@/lib/apiAuth', () => ({ authenticate: vi.fn() }))
vi.mock('@/lib/clock', () => ({ now: vi.fn() }))
vi.mock('@/lib/briefing', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/briefing')>()),
  buildBriefing: vi.fn(),
}))

const db = vi.mocked(prisma, true)
const mockAuthenticate = vi.mocked(authenticate)
const mockBuild = vi.mocked(buildBriefing)

const admitted = { status: 'ACTIVE', termsVersion: 1 }
const yoyo = { id: 'persona_owner', role: 'OWNER', ...admitted }
const kara = { id: 'persona_l1', role: 'CLIENT', ...admitted }
const ADDRESS = '12 Hidden Lane, Springfield'
const settings = { timezone: 'America/New_York', bookingWindowDays: 28, termsVersion: 1, address: ADDRESS, addressNote: 'Gate 4471' }

// 19:05 EST on Thu 3 Dec 2026 (00:05Z on the 4th): tomorrow is Fri 4 Dec.
const NOW = new Date('2026-12-04T00:05:00Z')
const TOMORROW = '2026-12-04'
const SUMMARY = 'Fri 4 Dec: 1 visit. Kara at 10:00am — Gel manicure, 60 minutes.'
const BODY = `${SUMMARY}\n\nYour notes on Kara:\nAllergic to acetone.`

const get = (query = '') =>
  GET(new Request(`http://localhost:3000/api/v1/owner/briefing${query}`, { headers: { authorization: 'Bearer t' } }))

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(now).mockReturnValue(NOW)
  db.settings.upsert.mockResolvedValue(settings as never)
  mockAuthenticate.mockResolvedValue({ user: yoyo, via: 'bearer' } as never)
  mockBuild.mockImplementation(async (date) => ({
    date,
    body: BODY,
    generatedAt: new Date('2026-12-04T00:05:00Z'),
    source: 'template',
    narration: SUMMARY,
    notes: [{ clientName: 'Kara', notes: ['Allergic to acetone.'] }],
    visit: { clientName: 'Kara', startMinute: 600, serviceName: 'Gel manicure' },
    noteCount: 1,
  }))
})

describe('GET /api/v1/owner/briefing', () => {
  it('is 403 for a client and builds nothing', async () => {
    mockAuthenticate.mockResolvedValue({ user: kara, via: 'bearer' } as never)
    const res = await get(`?date=${TOMORROW}`)
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: 'forbidden' })
    expect(mockBuild).not.toHaveBeenCalled()
  })

  it('is 401 signed out', async () => {
    mockAuthenticate.mockResolvedValue(null)
    expect((await get()).status).toBe(401)
    expect(mockBuild).not.toHaveBeenCalled()
  })

  it('answers {date, body, generatedAt, source, narration, notes} for the date, built (or reused) as of the clock', async () => {
    const res = await get(`?date=${TOMORROW}`)
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(await res.json()).toEqual({
      date: TOMORROW,
      body: BODY,
      generatedAt: '2026-12-04T00:05:00.000Z',
      // Always "template" (ADR 0111); kept because the app reads it.
      source: 'template',
      // The summary alone, kept apart from her notes.
      narration: SUMMARY,
      notes: [{ clientName: 'Kara', notes: ['Allergic to acetone.'] }],
    })
    expect(mockBuild).toHaveBeenCalledWith(TOMORROW, NOW)
  })

  it('without a date: tomorrow in studio time (the Today preview)', async () => {
    await get()
    expect(mockBuild).toHaveBeenCalledWith(TOMORROW, NOW)
  })

  it('never carries the studio address', async () => {
    expect(JSON.stringify(await (await get()).json())).not.toContain(ADDRESS)
  })

  it('a past date is answered (frozen by buildBriefing); up to the booking window ahead too', async () => {
    expect((await get('?date=2026-11-01')).status).toBe(200)
    expect((await get('?date=2026-12-31')).status).toBe(200) // today 3 Dec + 28
    expect(mockBuild).toHaveBeenCalledWith('2026-11-01', NOW)
  })

  it('400 invalid_date beyond the booking window, so arbitrary future dates create no rows', async () => {
    for (const far of ['2027-01-01', '2099-06-01']) {
      const res = await get(`?date=${far}`)
      expect(res.status).toBe(400)
      expect(await res.json()).toMatchObject({ error: 'invalid_date' })
    }
    expect(mockBuild).not.toHaveBeenCalled()
  })

  it('400 invalid_date for a date that is not a real YYYY-MM-DD', async () => {
    for (const bad of ['2026-02-30', '4 Dec', '']) {
      const res = await get(`?date=${encodeURIComponent(bad)}`)
      expect(res.status).toBe(400)
      expect(await res.json()).toMatchObject({ error: 'invalid_date' })
    }
    expect(mockBuild).not.toHaveBeenCalled()
  })
})
