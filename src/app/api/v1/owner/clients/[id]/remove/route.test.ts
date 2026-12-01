import { describe, it, expect, vi, beforeEach } from 'vitest'
import { POST } from './route'
import { prisma } from '@/lib/db'
import { authenticate } from '@/lib/apiAuth'
import { removeClient } from '@/lib/removal'

vi.mock('@/lib/db', () => ({ prisma: { settings: { upsert: vi.fn() } } }))
vi.mock('@/lib/apiAuth', () => ({ authenticate: vi.fn() }))
vi.mock('@/lib/removal', () => ({ removeClient: vi.fn() }))

const db = vi.mocked(prisma, true)
const mockAuthenticate = vi.mocked(authenticate)

const admitted = { status: 'ACTIVE', phoneVerifiedAt: new Date('2026-11-01T00:00:00Z'), termsVersion: 1 }
const yoyo = { id: 'persona_owner', role: 'OWNER', ...admitted }
const kara = { id: 'persona_l1', role: 'CLIENT', ...admitted }

const removed = {
  ok: true as const,
  client: { id: 'persona_l2', status: 'REMOVED' as const, removedAt: '2026-12-01T15:00:00.000Z' },
  cancelled: [{ id: 'bk_mia_plus3', date: '2026-12-04' }],
}

const post = (id = 'persona_l2') =>
  POST(new Request(`http://localhost:3000/api/v1/owner/clients/${id}/remove`, { method: 'POST', headers: { authorization: 'Bearer t' } }), {
    params: Promise.resolve({ id }),
  })

beforeEach(() => {
  vi.resetAllMocks()
  db.settings.upsert.mockResolvedValue({ termsVersion: 1 } as never)
  mockAuthenticate.mockResolvedValue({ user: yoyo, via: 'bearer' } as never)
  vi.mocked(removeClient).mockResolvedValue(removed)
})

describe('POST /api/v1/owner/clients/[id]/remove', () => {
  it('is 403 for a client and removes no one', async () => {
    mockAuthenticate.mockResolvedValue({ user: kara, via: 'bearer' } as never)
    expect((await post()).status).toBe(403)
    expect(removeClient).not.toHaveBeenCalled()
  })

  it('removes and blocks → 200 {client, cancelled}', async () => {
    const res = await post()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ client: removed.client, cancelled: removed.cancelled })
    expect(removeClient).toHaveBeenCalledWith('persona_l2')
  })

  it('the owner removing herself is 400 cannot_remove_owner', async () => {
    vi.mocked(removeClient).mockResolvedValue({ ok: false, status: 400, error: 'cannot_remove_owner', message: "You can't remove yourself." })
    const res = await post('persona_owner')
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'cannot_remove_owner', message: "You can't remove yourself." })
  })

  it('not a client is 404', async () => {
    vi.mocked(removeClient).mockResolvedValue({ ok: false, status: 404, error: 'not_found', message: "We couldn't find that client." })
    expect((await post('nope')).status).toBe(404)
  })
})
