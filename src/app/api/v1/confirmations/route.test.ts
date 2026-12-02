import { describe, it, expect, vi, beforeEach } from 'vitest'
import { GET } from './route'
import { prisma } from '@/lib/db'
import { authenticate } from '@/lib/apiAuth'
import { now } from '@/lib/clock'

// The route runs the real joinRequests.ts and dto.ts against a mocked database.
vi.mock('@/lib/db', () => ({
  prisma: {
    settings: { upsert: vi.fn() },
    joinConfirmation: { findMany: vi.fn() },
  },
}))
vi.mock('@/lib/apiAuth', () => ({ authenticate: vi.fn() }))
vi.mock('@/lib/clock', () => ({ now: vi.fn() }))
vi.mock('@/lib/notify', () => ({ notify: vi.fn() }))

const mockPrisma = vi.mocked(prisma, true)
const mockAuthenticate = vi.mocked(authenticate)

const NOW = new Date('2026-12-01T15:00:00Z')
const kara = { id: 'persona_l1', role: 'CLIENT', status: 'ACTIVE', phoneVerifiedAt: new Date('2026-11-01T00:00:00Z'), termsVersion: 1 }
const priya = { id: 'persona_requester', role: 'CLIENT', status: 'PENDING', phoneVerifiedAt: NOW, termsVersion: 1 }

// What a whole row would carry if the select were dropped: none of it may reach Kara.
const row = {
  id: 'conf_priya_kara',
  answer: null,
  createdAt: new Date('2026-12-01T14:00:00Z'),
  memberId: 'persona_l1',
  namedAs: 'Kara Lee',
  note: null,
  request: {
    id: 'req_priya',
    status: 'CONFIRMING',
    nameGiven: 'Priya Shah',
    deadlineAt: new Date('2026-12-03T14:00:00Z'),
    phraseOk: true,
    requesterId: 'persona_requester',
    confirmations: [{ namedAs: 'Jen S.' }],
  },
}

const get = () =>
  GET(new Request('http://localhost:3000/api/v1/confirmations', { headers: { authorization: 'Bearer t' } }))

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(now).mockReturnValue(NOW)
  mockPrisma.settings.upsert.mockResolvedValue({ termsVersion: 1 } as never)
  mockAuthenticate.mockResolvedValue({ user: kara, via: 'bearer' } as never)
  mockPrisma.joinConfirmation.findMany.mockResolvedValue([row] as never)
})

describe('GET /api/v1/confirmations', () => {
  it('is 401 signed out and reads nothing', async () => {
    mockAuthenticate.mockResolvedValue(null)
    expect((await get()).status).toBe(401)
    expect(mockPrisma.joinConfirmation.findMany).not.toHaveBeenCalled()
  })

  it('is 403 for someone not yet a member', async () => {
    mockAuthenticate.mockResolvedValue({ user: priya, via: 'bearer' } as never)
    expect((await get()).status).toBe(403)
    expect(mockPrisma.joinConfirmation.findMany).not.toHaveBeenCalled()
  })

  it("lists Kara's open asks as {id, requesterName, askedAt} only, private and uncached", async () => {
    const res = await get()
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(await res.json()).toStrictEqual({
      confirmations: [{ id: 'conf_priya_kara', requesterName: 'Priya Shah', askedAt: '2026-12-01T14:00:00.000Z' }],
    })
  })

  it('asks only for her own, unanswered, live asks as of the studio clock', async () => {
    await get()
    expect(mockPrisma.joinConfirmation.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { memberId: 'persona_l1', answer: null, request: { is: { status: 'CONFIRMING', deadlineAt: { gt: NOW } } } },
      }),
    )
  })

  it('an empty list when there is nothing to answer', async () => {
    mockPrisma.joinConfirmation.findMany.mockResolvedValue([] as never)
    expect(await (await get()).json()).toEqual({ confirmations: [] })
  })
})
