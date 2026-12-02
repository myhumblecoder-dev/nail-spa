import { describe, it, expect, vi, beforeEach } from 'vitest'
import { GET } from './route'
import { prisma } from '@/lib/db'
import { authenticate } from '@/lib/apiAuth'
import { ME_SELECT } from '@/lib/dto'

vi.mock('@/lib/db', () => ({
  prisma: {
    user: { findUnique: vi.fn() },
    settings: { upsert: vi.fn() },
  },
}))
vi.mock('@/lib/apiAuth', () => ({ authenticate: vi.fn() }))

const mockPrisma = vi.mocked(prisma, true)
const mockAuthenticate = vi.mocked(authenticate)

const verified = new Date('2026-11-01T12:00:00Z')
const priyaRow = {
  id: 'persona_requester',
  name: 'Priya Shah',
  role: 'CLIENT',
  status: 'PENDING',
  phone: '+15555550103',
  phoneVerifiedAt: verified,
  termsVersion: 1,
  depth: null,
  isDemo: false,
  bookingPaused: false,
  joinRequest: { status: 'CONFIRMING' },
}

const get = () => GET(new Request('http://localhost:3000/api/v1/me', { headers: { authorization: 'Bearer t' } }))

beforeEach(() => {
  vi.resetAllMocks()
  mockPrisma.settings.upsert.mockResolvedValue({ termsVersion: 1, secretPhrase: 'babycakes', address: '1 Home St' } as never)
})

describe('GET /api/v1/me', () => {
  it('is 401 signed_out without a session', async () => {
    mockAuthenticate.mockResolvedValue(null)

    const res = await get()
    expect(res.status).toBe(401)
    await expect(res.json()).resolves.toEqual({ error: 'signed_out' })
  })

  it("returns the caller's DTO, read with the DTO's own select", async () => {
    mockAuthenticate.mockResolvedValue({ user: { id: 'persona_requester' }, via: 'bearer' } as never)
    mockPrisma.user.findUnique.mockResolvedValue(priyaRow as never)

    const res = await get()
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toEqual({
      id: 'persona_requester',
      name: 'Priya Shah',
      role: 'CLIENT',
      stage: 'request_pending',
      canInvite: false,
      termsVersionRequired: 1,
      phoneMasked: '•••-•••-0103',
      isDemo: false,
      bookingPaused: false,
    })
    expect(mockPrisma.user.findUnique).toHaveBeenCalledWith({
      where: { id: 'persona_requester' },
      select: ME_SELECT,
    })
  })

  it('is never cached by a browser or proxy: it is per-person', async () => {
    mockAuthenticate.mockResolvedValue({ user: { id: 'persona_requester' }, via: 'bearer' } as never)
    mockPrisma.user.findUnique.mockResolvedValue(priyaRow as never)

    expect((await get()).headers.get('cache-control')).toBe('private, no-store')
  })

  it('answers a removed member with stage removed, not 403: the app needs it to show the neutral screen', async () => {
    mockAuthenticate.mockResolvedValue({ user: { id: 'persona_removed', status: 'REMOVED' }, via: 'bearer' } as never)
    mockPrisma.user.findUnique.mockResolvedValue({
      ...priyaRow,
      id: 'persona_removed',
      status: 'REMOVED',
      depth: 2,
      joinRequest: null,
    } as never)

    const res = await get()
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({ id: 'persona_removed', stage: 'removed' })
  })

  it('is 401 if the user row vanished between the session read and this one', async () => {
    mockAuthenticate.mockResolvedValue({ user: { id: 'gone' }, via: 'bearer' } as never)
    mockPrisma.user.findUnique.mockResolvedValue(null)

    expect((await get()).status).toBe(401)
  })
})
