import { describe, it, expect, vi, beforeEach } from 'vitest'
import { after } from 'next/server'
import { GET, POST } from './route'
import { prisma } from '@/lib/db'
import { lockLiveUser } from '@/lib/liveUser'
import { authenticate } from '@/lib/apiAuth'
import { now } from '@/lib/clock'

// The route runs the real joinRequests.ts and dto.ts against a mocked database.
vi.mock('@/lib/db', () => ({
  prisma: {
    $transaction: vi.fn(),
    settings: { upsert: vi.fn() },
    joinConfirmation: { findFirst: vi.fn(), findMany: vi.fn(), updateMany: vi.fn() },
    joinRequest: { updateMany: vi.fn() },
  },
}))
// The share-locked liveness check is proven on Postgres (src/lib/deletion.db.test.ts).
vi.mock('@/lib/liveUser', () => ({ lockLiveUser: vi.fn() }))
vi.mock('@/lib/apiAuth', () => ({ authenticate: vi.fn() }))
vi.mock('@/lib/clock', () => ({ now: vi.fn() }))
vi.mock('@/lib/notify', () => ({ notify: vi.fn() }))
vi.mock('next/server', () => ({ after: vi.fn() }))

const mockPrisma = vi.mocked(prisma, true)
const mockAuthenticate = vi.mocked(authenticate)
const mockAfter = vi.mocked(after)

const NOW = new Date('2026-12-01T15:00:00Z')
const DEADLINE = new Date('2026-12-03T14:00:00Z')
const kara = { id: 'persona_l1', role: 'CLIENT', status: 'ACTIVE', phoneVerifiedAt: new Date('2026-11-01T00:00:00Z'), termsVersion: 1 }
const mia = { ...kara, id: 'persona_l2' }

const row = (over: { answer?: 'YES' | 'NO' | null; status?: string; deadlineAt?: Date } = {}) => ({
  id: 'conf_priya_kara',
  answer: over.answer ?? null,
  createdAt: new Date('2026-12-01T14:00:00Z'),
  // Fields a whole row would carry: none may reach the member.
  note: 'Gym friend, lovely.',
  namedAs: 'Kara Lee',
  memberId: 'persona_l1',
  request: {
    id: 'req_priya',
    status: over.status ?? 'CONFIRMING',
    nameGiven: 'Priya Shah',
    deadlineAt: over.deadlineAt ?? DEADLINE,
    phraseOk: true,
    requesterId: 'persona_requester',
  },
})

let deferred: (() => unknown)[] = []

const ctx = (id: string) => ({ params: Promise.resolve({ id }) })
const req = (method: string, body?: unknown) =>
  new Request('http://localhost:3000/api/v1/confirmations/conf_priya_kara', {
    method,
    headers: { authorization: 'Bearer t', 'content-type': 'application/json' },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  })
const get = (id = 'conf_priya_kara') => GET(req('GET'), ctx(id))
const post = (body: unknown, id = 'conf_priya_kara') => POST(req('POST', body), ctx(id))

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(prisma.$transaction).mockImplementation((async (fn: (tx: typeof prisma) => unknown) => fn(prisma)) as never)
  vi.mocked(lockLiveUser).mockResolvedValue(true)
  deferred = []
  vi.mocked(now).mockReturnValue(NOW)
  mockPrisma.settings.upsert.mockResolvedValue({ termsVersion: 1 } as never)
  mockAuthenticate.mockResolvedValue({ user: kara, via: 'bearer' } as never)
  // findFirst is scoped by memberId: Kara's row for Kara, nothing for anyone else.
  mockPrisma.joinConfirmation.findFirst.mockImplementation((async (args: { where: { id: string; memberId: string } }) =>
    args.where.id === 'conf_priya_kara' && args.where.memberId === 'persona_l1' ? row() : null) as never)
  mockPrisma.joinConfirmation.updateMany.mockResolvedValue({ count: 1 } as never)
  mockAfter.mockImplementation((task) => {
    deferred.push(task as () => unknown)
  })
})

const runDeferred = () => Promise.all(deferred.map((task) => task()))

describe('GET /api/v1/confirmations/[id]', () => {
  it('is 401 signed out', async () => {
    mockAuthenticate.mockResolvedValue(null)
    expect((await get()).status).toBe(401)
    expect(mockPrisma.joinConfirmation.findFirst).not.toHaveBeenCalled()
  })

  it('Kara sees exactly {id, requesterName, state: open}, private and uncached', async () => {
    const res = await get()
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(await res.json()).toStrictEqual({ id: 'conf_priya_kara', requesterName: 'Priya Shah', state: 'open' })
    expect(mockPrisma.joinConfirmation.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'conf_priya_kara', memberId: 'persona_l1' } }),
    )
  })

  it("Mia opening Kara's id gets the same 404 as a missing id", async () => {
    mockAuthenticate.mockResolvedValue({ user: mia, via: 'bearer' } as never)
    const theirs = await get()
    mockAuthenticate.mockResolvedValue({ user: kara, via: 'bearer' } as never)
    const missing = await get('conf_nope')
    expect(theirs.status).toBe(404)
    expect(missing.status).toBe(404)
    expect(await theirs.json()).toEqual(await missing.json())
  })

  it.each([
    ['decided', row({ status: 'APPROVED' })],
    ['past its deadline', row({ deadlineAt: NOW })],
  ])('already sorted (%s) → state closed', async (_label, r) => {
    mockPrisma.joinConfirmation.findFirst.mockResolvedValue(r as never)
    expect(await (await get()).json()).toMatchObject({ state: 'closed' })
  })

  it('after answering → state answered', async () => {
    mockPrisma.joinConfirmation.findFirst.mockResolvedValue(row({ answer: 'YES' }) as never)
    expect(await (await get()).json()).toMatchObject({ state: 'answered' })
  })
})

describe('POST /api/v1/confirmations/[id]', () => {
  it('is 401 signed out and writes nothing', async () => {
    mockAuthenticate.mockResolvedValue(null)
    expect((await post({ answer: 'YES' })).status).toBe(401)
    expect(mockPrisma.joinConfirmation.updateMany).not.toHaveBeenCalled()
  })

  it('Kara answers yes: the row gets answer YES, her note and respondedAt; she gets {state: answered}', async () => {
    const res = await post({ answer: 'YES', note: 'Gym friend, lovely.' })
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(await res.json()).toStrictEqual({ id: 'conf_priya_kara', requesterName: 'Priya Shah', state: 'answered' })
    expect(mockPrisma.joinConfirmation.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { answer: 'YES', note: 'Gym friend, lovely.', respondedAt: NOW } }),
    )
  })

  it("Mia posting to Kara's id gets 404 and nothing is written or handed over", async () => {
    mockAuthenticate.mockResolvedValue({ user: mia, via: 'bearer' } as never)
    const res = await post({ answer: 'NO' })
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'not_found' })
    expect(mockPrisma.joinConfirmation.updateMany).not.toHaveBeenCalled()
    expect(mockAfter).not.toHaveBeenCalled()
  })

  it('answering twice → 409 already_answered', async () => {
    mockPrisma.joinConfirmation.findFirst.mockResolvedValue(row({ answer: 'YES' }) as never)
    const res = await post({ answer: 'NO' })
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'already_answered' })
    expect(mockPrisma.joinConfirmation.updateMany).not.toHaveBeenCalled()
  })

  it('answering a sorted request → 409 closed', async () => {
    mockPrisma.joinConfirmation.findFirst.mockResolvedValue(row({ deadlineAt: NOW }) as never)
    const res = await post({ answer: 'YES' })
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'closed' })
  })

  it.each([
    ['not JSON', 'nope'],
    ['no answer', { note: 'hi' }],
    ['a note over 280', { answer: 'YES', note: 'x'.repeat(281) }],
  ])('%s → 400 invalid_body, nothing read or written', async (_label, body) => {
    const res = await post(body)
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('invalid_body')
    expect(mockPrisma.joinConfirmation.findFirst).not.toHaveBeenCalled()
    expect(mockPrisma.joinConfirmation.updateMany).not.toHaveBeenCalled()
  })

  it('the last answer moves the request to Yoyo, after the response', async () => {
    mockPrisma.joinConfirmation.findMany.mockResolvedValue([{ answer: 'YES' }] as never)
    mockPrisma.joinRequest.updateMany.mockResolvedValue({ count: 1 } as never)
    await post({ answer: 'YES' })
    expect(mockPrisma.joinRequest.updateMany).not.toHaveBeenCalled()
    await runDeferred()
    expect(mockPrisma.joinRequest.updateMany).toHaveBeenCalledWith({
      where: { id: 'req_priya', status: 'CONFIRMING' },
      data: { status: 'WITH_OWNER' },
    })
  })

  it('another matched member still to answer: the request stays CONFIRMING', async () => {
    mockPrisma.joinConfirmation.findMany.mockResolvedValue([{ answer: 'YES' }, { answer: null }] as never)
    await post({ answer: 'YES' })
    await runDeferred()
    expect(mockPrisma.joinRequest.updateMany).not.toHaveBeenCalled()
  })

  it('a failed hand-over is logged, not thrown: the deadline cron is the backstop', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    mockPrisma.joinConfirmation.findMany.mockRejectedValue(new Error('db down'))
    await post({ answer: 'YES' })
    await expect(runDeferred()).resolves.toBeDefined()
    expect(error).toHaveBeenCalled()
    error.mockRestore()
  })
})
