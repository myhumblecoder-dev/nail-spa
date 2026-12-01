import { describe, it, expect, vi, beforeEach } from 'vitest'
import { POST } from './route'
import { prisma } from '@/lib/db'
import { authenticate } from '@/lib/apiAuth'
import { clearClientPause } from '@/lib/clients'

vi.mock('@/lib/db', () => ({ prisma: { settings: { upsert: vi.fn() } } }))
vi.mock('@/lib/apiAuth', () => ({ authenticate: vi.fn() }))
vi.mock('@/lib/clients', () => ({ clearClientPause: vi.fn() }))

const db = vi.mocked(prisma, true)
const mockAuthenticate = vi.mocked(authenticate)

const admitted = { status: 'ACTIVE', phoneVerifiedAt: new Date('2026-11-01T00:00:00Z'), termsVersion: 1 }
const yoyo = { id: 'persona_owner', role: 'OWNER', ...admitted }
const mia = { id: 'persona_l2', role: 'CLIENT', ...admitted }

const cleared = { id: 'persona_l2', noShowCount: 0, bookingPaused: false, pauseClearedAt: '2026-12-01T15:00:00.000Z' }

const post = (id = 'persona_l2') =>
  POST(
    new Request(`http://localhost:3000/api/v1/owner/clients/${id}/clear-pause`, { method: 'POST', headers: { authorization: 'Bearer t' } }),
    { params: Promise.resolve({ id }) },
  )

beforeEach(() => {
  vi.resetAllMocks()
  db.settings.upsert.mockResolvedValue({ termsVersion: 1 } as never)
  mockAuthenticate.mockResolvedValue({ user: yoyo, via: 'bearer' } as never)
  vi.mocked(clearClientPause).mockResolvedValue(cleared)
})

describe('POST /api/v1/owner/clients/[id]/clear-pause', () => {
  it('Mia cannot clear her own pause: 403', async () => {
    mockAuthenticate.mockResolvedValue({ user: mia, via: 'bearer' } as never)
    expect((await post()).status).toBe(403)
    expect(clearClientPause).not.toHaveBeenCalled()
  })

  it('noShowCount 0 and bookingPaused false, both (ADR 0006)', async () => {
    const res = await post()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ client: cleared })
    expect(clearClientPause).toHaveBeenCalledWith('persona_l2')
  })

  it('not an active client is 404', async () => {
    vi.mocked(clearClientPause).mockResolvedValue(null)
    expect((await post('persona_removed')).status).toBe(404)
  })
})
