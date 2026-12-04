import { describe, it, expect, vi, beforeEach } from 'vitest'
import { GET } from './route'
import { prisma } from '@/lib/db'
import { authenticate } from '@/lib/apiAuth'
import { now } from '@/lib/clock'
import { DEMO_ADDRESS } from '@/lib/addressWindow'

vi.mock('@/lib/db', () => ({ prisma: { settings: { upsert: vi.fn() }, booking: { findFirst: vi.fn() } } }))
vi.mock('@/lib/apiAuth', () => ({ authenticate: vi.fn() }))
vi.mock('@/lib/clock', () => ({ now: vi.fn() }))

const mockPrisma = vi.mocked(prisma, true)
const mockAuthenticate = vi.mocked(authenticate)
const mockNow = vi.mocked(now)

const ADDRESS = '123 Example Lane, Springfield'
const NOTE = 'Side door, ring twice.'
const settings = { termsVersion: 1, timezone: 'America/New_York', address: ADDRESS, addressNote: NOTE }

const kara = { id: 'persona_l1', role: 'CLIENT', status: 'ACTIVE', isDemo: false, phoneVerifiedAt: new Date('2026-11-01T00:00:00Z'), termsVersion: 1 }
const mia = { ...kara, id: 'persona_l2' }
const demo = { ...kara, id: 'persona_demo', isDemo: true }
const removed = { ...kara, id: 'persona_removed', status: 'REMOVED' }

// Kara's visit is Thu 10 Dec 2026. The window opens 17:00 EST on Wed 9 Dec.
const karaVisit = { date: '2026-12-10', status: 'BOOKED' }
const INSIDE = new Date('2026-12-09T17:00:00-05:00')
const BEFORE = new Date('2026-12-09T16:59:00-05:00')

const get = (id = 'bk_kara') =>
  GET(new Request(`http://localhost:3104/api/v1/bookings/${id}/address`, { headers: { authorization: 'Bearer t' } }), {
    params: Promise.resolve({ id }),
  })

// Plays the scoped query: only Kara's own booking id, for Kara, finds a row.
function bookings(rows: Record<string, { clientId: string; date: string; status: string }>) {
  mockPrisma.booking.findFirst.mockImplementation((async (args: { where: { id: string; clientId: string } }) => {
    const row = rows[args.where.id]
    return row && row.clientId === args.where.clientId ? { date: row.date, status: row.status } : null
  }) as never)
}

beforeEach(() => {
  vi.resetAllMocks()
  mockPrisma.settings.upsert.mockResolvedValue(settings as never)
  mockAuthenticate.mockResolvedValue({ user: kara, via: 'bearer' } as never)
  mockNow.mockReturnValue(INSIDE)
  bookings({ bk_kara: { clientId: 'persona_l1', ...karaVisit } })
})

describe('GET /api/v1/bookings/[id]/address (ADR 0110)', () => {
  it("answers the caller's own booking inside the window with the address, never cached", async () => {
    const res = await get()
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(await res.json()).toEqual({ address: ADDRESS, addressNote: NOTE })
  })

  it('scopes the lookup to the caller', async () => {
    await get()
    expect(mockPrisma.booking.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'bk_kara', clientId: 'persona_l1' } }),
    )
  })

  it('a null arrival note comes back as null', async () => {
    mockPrisma.settings.upsert.mockResolvedValue({ ...settings, addressNote: null } as never)
    expect(await (await get()).json()).toEqual({ address: ADDRESS, addressNote: null })
  })

  describe('every refusal is the same 404, byte for byte', () => {
    const refusals: [string, () => void, string?][] = [
      ["another client's booking", () => mockAuthenticate.mockResolvedValue({ user: mia, via: 'bearer' } as never)],
      ['an unknown id', () => {}, 'bk_nope'],
      ['before the window opens', () => mockNow.mockReturnValue(BEFORE)],
      ['after the visit day', () => mockNow.mockReturnValue(new Date('2026-12-11T00:00:00-05:00'))],
      ['a cancelled visit', () => bookings({ bk_kara: { clientId: 'persona_l1', date: '2026-12-10', status: 'CANCELLED' } })],
      ['a no-show', () => bookings({ bk_kara: { clientId: 'persona_l1', date: '2026-12-10', status: 'NO_SHOW' } })],
      [
        'a completed visit the evening before',
        () => bookings({ bk_kara: { clientId: 'persona_l1', date: '2026-12-10', status: 'COMPLETED' } }),
      ],
      ['no address set', () => mockPrisma.settings.upsert.mockResolvedValue({ ...settings, address: null, addressNote: null } as never)],
      ['a blank address', () => mockPrisma.settings.upsert.mockResolvedValue({ ...settings, address: '  ' } as never)],
    ]

    it.each(refusals)('%s', async (_label, arrange, id) => {
      // The reference: an unknown id, answered by the same route.
      const reference = await get('bk_reference_missing')
      const referenceBody = await reference.text()

      arrange()
      const res = await get(id)
      const body = await res.text()

      expect(res.status).toBe(404)
      expect(body).toBe('{"error":"not_found"}')
      expect(body).toBe(referenceBody)
      expect(res.status).toBe(reference.status)
      expect(res.headers.get('cache-control')).toBe(reference.headers.get('cache-control'))
      expect(body).not.toContain(ADDRESS)
    })
  })

  it('refuses a removed member at the guard, before any lookup', async () => {
    mockAuthenticate.mockResolvedValue({ user: removed, via: 'bearer' } as never)
    const res = await get()
    expect(res.status).toBe(403)
    expect(mockPrisma.booking.findFirst).not.toHaveBeenCalled()
    expect(await res.text()).not.toContain(ADDRESS)
  })

  it('is 401 signed out', async () => {
    mockAuthenticate.mockResolvedValue(null)
    expect((await get()).status).toBe(401)
    expect(mockPrisma.booking.findFirst).not.toHaveBeenCalled()
  })

  describe('the demo account (owner ruling: any upcoming booked visit, any time, the placeholder)', () => {
    beforeEach(() => {
      mockAuthenticate.mockResolvedValue({ user: demo, via: 'bearer' } as never)
      bookings({ bk_demo: { clientId: 'persona_demo', ...karaVisit } })
    })

    const expectPlaceholder = async (res: Response) => {
      expect(res.status).toBe(200)
      expect(res.headers.get('cache-control')).toBe('private, no-store')
      const body = await res.text()
      expect(JSON.parse(body)).toEqual(DEMO_ADDRESS)
      expect(body).not.toContain(ADDRESS)
      expect(body).not.toContain(NOTE)
    }

    it('gets the placeholder inside the window, never the real address', async () => {
      await expectPlaceholder(await get('bk_demo'))
    })

    it('gets the placeholder at 09:00 two days before, outside any real window', async () => {
      mockNow.mockReturnValue(new Date('2026-12-08T09:00:00-05:00'))
      await expectPlaceholder(await get('bk_demo'))
    })

    it('gets the placeholder when Yoyo has no address set', async () => {
      mockPrisma.settings.upsert.mockResolvedValue({ ...settings, address: null, addressNote: null } as never)
      await expectPlaceholder(await get('bk_demo'))
    })

    it.each([
      ['a cancelled visit', 'CANCELLED', '2026-12-10'],
      ['a no-show', 'NO_SHOW', '2026-12-10'],
      ['a past booked visit', 'BOOKED', '2026-12-07'],
    ])('%s is the same 404', async (_label, status, date) => {
      bookings({ bk_demo: { clientId: 'persona_demo', date, status } })
      const reference = await get('bk_reference_missing')
      const res = await get('bk_demo')
      expect(res.status).toBe(404)
      expect(await res.text()).toBe(await reference.text())
    })
  })

  it('never logs the address', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}))
    await get()
    for (const spy of spies) {
      for (const call of spy.mock.calls) expect(JSON.stringify(call)).not.toContain(ADDRESS)
      spy.mockRestore()
    }
  })
})
