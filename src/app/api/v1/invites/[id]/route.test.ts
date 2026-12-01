import { describe, it, expect, vi, beforeEach } from 'vitest'
import { DELETE } from './route'
import { prisma } from '@/lib/db'
import { authenticate } from '@/lib/apiAuth'
import { now } from '@/lib/clock'

vi.mock('@/lib/db', () => ({
  prisma: {
    settings: { upsert: vi.fn() },
    invite: { updateMany: vi.fn(), findFirst: vi.fn() },
  },
}))
vi.mock('@/lib/apiAuth', () => ({ authenticate: vi.fn() }))
vi.mock('@/lib/clock', () => ({ now: vi.fn() }))

const db = vi.mocked(prisma, true)
const mockAuthenticate = vi.mocked(authenticate)

const NOW = new Date('2026-12-01T15:00:00Z')
const EXPIRES = new Date('2026-12-08T15:00:00Z')
const kara = { id: 'persona_l1', role: 'CLIENT', status: 'ACTIVE', depth: 1, phoneVerifiedAt: NOW, termsVersion: 1 }

const del = (id: string) =>
  DELETE(
    new Request(`http://localhost:3000/api/v1/invites/${id}`, { method: 'DELETE', headers: { authorization: 'Bearer t' } }),
    { params: Promise.resolve({ id }) }
  )

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(now).mockReturnValue(NOW)
  db.settings.upsert.mockResolvedValue({ termsVersion: 1 } as never)
  mockAuthenticate.mockResolvedValue({ user: kara, via: 'bearer' } as never)
})

describe('DELETE /api/v1/invites/[id]', () => {
  it('revokes my unused invite → 200 {invite} with state revoked', async () => {
    db.invite.updateMany.mockResolvedValue({ count: 1 } as never)
    db.invite.findFirst.mockResolvedValue({
      id: 'inv_1',
      inviteeName: 'Lee Wong',
      expiresAt: EXPIRES,
      usedAt: null,
      revokedAt: NOW,
    } as never)

    const res = await del('inv_1')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      invite: { id: 'inv_1', name: 'Lee Wong', state: 'revoked', expiresAt: EXPIRES.toISOString() },
    })
    expect(db.invite.updateMany).toHaveBeenCalledWith({
      where: { id: 'inv_1', inviterId: kara.id, usedAt: null, revokedAt: null },
      data: { revokedAt: NOW },
    })
  })

  it("someone else's, a used or an unknown invite is the same 404", async () => {
    db.invite.updateMany.mockResolvedValue({ count: 0 } as never)
    db.invite.findFirst.mockResolvedValue(null)
    const bodies = []
    for (const id of ['inv_mias', 'inv_used', 'nope']) {
      const res = await del(id)
      expect(res.status).toBe(404)
      bodies.push(await res.text())
    }
    expect(new Set(bodies).size).toBe(1)
    expect(JSON.parse(bodies[0])).toMatchObject({ error: 'not_found' })
  })

  it('is 401 signed out', async () => {
    mockAuthenticate.mockResolvedValue(null)
    expect((await del('inv_1')).status).toBe(401)
    expect(db.invite.updateMany).not.toHaveBeenCalled()
  })
})
