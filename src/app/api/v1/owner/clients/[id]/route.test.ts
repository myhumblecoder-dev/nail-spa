import { describe, it, expect, vi, beforeEach } from 'vitest'
import { GET } from './route'
import { prisma } from '@/lib/db'
import { authenticate } from '@/lib/apiAuth'
import { getClient } from '@/lib/clients'

vi.mock('@/lib/db', () => ({ prisma: { settings: { upsert: vi.fn() } } }))
vi.mock('@/lib/apiAuth', () => ({ authenticate: vi.fn() }))
vi.mock('@/lib/clients', () => ({ getClient: vi.fn() }))

const db = vi.mocked(prisma, true)
const mockAuthenticate = vi.mocked(authenticate)

const admitted = { status: 'ACTIVE', phoneVerifiedAt: new Date('2026-11-01T00:00:00Z'), termsVersion: 1 }
const yoyo = { id: 'persona_owner', role: 'OWNER', ...admitted }
const kara = { id: 'persona_l1', role: 'CLIENT', ...admitted }

const detail = {
  id: 'persona_l2',
  name: 'Mia Chen',
  phone: '+15555550102',
  invitedBy: { id: 'persona_l1', name: 'Kara Lee' },
  notes: [{ id: 'note_mia', body: 'Prefers almond.' }],
  noShowCount: 2,
  bookingPaused: true,
}

const get = (id = 'persona_l2') =>
  GET(new Request(`http://localhost:3000/api/v1/owner/clients/${id}`, { headers: { authorization: 'Bearer t' } }), {
    params: Promise.resolve({ id }),
  })

beforeEach(() => {
  vi.resetAllMocks()
  db.settings.upsert.mockResolvedValue({ termsVersion: 1 } as never)
  mockAuthenticate.mockResolvedValue({ user: yoyo, via: 'bearer' } as never)
  vi.mocked(getClient).mockResolvedValue(detail as never)
})

describe('GET /api/v1/owner/clients/[id]', () => {
  it("Kara GETting Mia's detail gets 403, and nothing is read", async () => {
    mockAuthenticate.mockResolvedValue({ user: kara, via: 'bearer' } as never)
    const res = await get()
    expect(res.status).toBe(403)
    expect(getClient).not.toHaveBeenCalled()
  })

  it("Yoyo sees Mia's phone, invitedBy Kara, notes, noShowCount 2 and the pause", async () => {
    const res = await get()
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(await res.json()).toEqual({ client: detail })
    expect(getClient).toHaveBeenCalledWith('persona_l2')
  })

  it('anyone who is not a client is 404 not_found', async () => {
    vi.mocked(getClient).mockResolvedValue(null)
    const res = await get('persona_owner')
    expect(res.status).toBe(404)
    expect((await res.json()).error).toBe('not_found')
  })
})
