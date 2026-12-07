import { describe, it, expect, vi, beforeEach } from 'vitest'
import { after } from 'next/server'
import { DELETE, POST } from './route'
import { prisma } from '@/lib/db'
import { lockLiveUserForWrite } from '@/lib/liveUser'
import { authenticate } from '@/lib/apiAuth'
import { now } from '@/lib/clock'
import { notify } from '@/lib/notify'
import { identityHmac } from '@/lib/blocklist'

// The route runs the real joinRequests.ts against a mocked database, so the
// byte-for-byte comparison below covers every outcome end to end.
vi.mock('@/lib/db', () => ({
  prisma: {
    $transaction: vi.fn(),
    settings: { upsert: vi.fn() },
    joinRequest: { findUnique: vi.fn(), create: vi.fn(), deleteMany: vi.fn() },
    user: { findMany: vi.fn(), findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    account: { findMany: vi.fn() },
    blockedIdentity: { findMany: vi.fn() },
    rateLimit: { upsert: vi.fn() },
  },
}))
// The share-locked liveness check is proven on Postgres (src/lib/deletion.db.test.ts).
vi.mock('@/lib/liveUser', () => ({ lockLiveUser: vi.fn(), lockLiveUserForWrite: vi.fn() }))
vi.mock('@/lib/apiAuth', () => ({ authenticate: vi.fn() }))
vi.mock('@/lib/clock', () => ({ now: vi.fn() }))
vi.mock('@/lib/notify', () => ({ notify: vi.fn() }))
vi.mock('next/server', () => ({ after: vi.fn() }))

const mockPrisma = vi.mocked(prisma, true)
const mockAuthenticate = vi.mocked(authenticate)
const mockNotify = vi.mocked(notify)
const mockAfter = vi.mocked(after)

const NOW = new Date('2026-12-01T15:00:00Z')

const nina = {
  id: 'persona_newcomer',
  role: 'CLIENT',
  status: 'PENDING',
  name: 'Nina',
  email: 'nina@example.com',
  termsVersion: 1,
}

let rateCount = 1
let deferred: (() => unknown)[] = []

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(prisma.$transaction).mockImplementation((async (fn: (tx: typeof prisma) => unknown) => fn(prisma)) as never)
  vi.mocked(lockLiveUserForWrite).mockResolvedValue(true)
  mockPrisma.user.update.mockResolvedValue({ joinRequestCount: 1 } as never)
  vi.stubEnv('IDENTITY_HMAC_KEY', 'test-identity-key')
  rateCount = 1
  deferred = []
  vi.mocked(now).mockReturnValue(NOW)
  mockAuthenticate.mockResolvedValue({ user: nina, via: 'bearer' } as never)
  mockAfter.mockImplementation((cb) => {
    deferred.push(cb as () => unknown)
  })
  mockPrisma.settings.upsert.mockResolvedValue({ secretPhrase: 'babycakes', requestTimeoutHours: 48, termsVersion: 1 } as never)
  mockPrisma.joinRequest.findUnique.mockResolvedValue(null as never)
  mockPrisma.user.findMany.mockResolvedValue([
    { id: 'persona_l1', name: 'Kara Lee' },
    { id: 'persona_l2', name: 'Mia Chen' },
  ] as never)
  mockPrisma.account.findMany.mockResolvedValue([] as never)
  mockPrisma.blockedIdentity.findMany.mockResolvedValue([] as never)
  mockPrisma.rateLimit.upsert.mockImplementation((async () => ({ count: rateCount })) as never)
  let seq = 0
  mockPrisma.joinRequest.create.mockImplementation((async (args: {
    data: { confirmations: { create: { memberId: string | null }[] } }
  }) => ({
    id: 'jr_1',
    confirmations: args.data.confirmations.create.map((c) => ({ id: `jc_${++seq}`, memberId: c.memberId })),
  })) as never)
  mockNotify.mockResolvedValue({ status: 'sent', channels: ['push'] })
})

const RIGHT = { phrase: ' BabyCakes ', name: 'Nina Park', knownMembers: ['Kara Lee', 'Jen S.'] }

function post(body: unknown, headers: Record<string, string> = {}) {
  return POST(
    new Request('http://localhost:3000/api/v1/join-request', {
      method: 'POST',
      headers: { authorization: 'Bearer tok', 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.7', ...headers },
      body: JSON.stringify(body),
    }),
  )
}

async function snapshot(res: Response) {
  return { status: res.status, headers: [...res.headers.entries()], body: await res.text() }
}

async function runDeferred() {
  for (const cb of deferred) await cb()
}

describe('POST /api/v1/join-request', () => {
  it('right phrase, matched member: 202 request_pending, Kara asked after the response', async () => {
    const res = await post(RIGHT)
    expect(res.status).toBe(202)
    expect(await res.json()).toEqual({ stage: 'request_pending' })
    expect(mockNotify).not.toHaveBeenCalled()

    await runDeferred()
    expect(mockNotify).toHaveBeenCalledTimes(1)
    expect(mockNotify).toHaveBeenCalledWith('persona_l1', 'member_confirmation_ask', {
      key: 'vouch-ask:jc_1',
      data: { confirmationId: 'jc_1', requesterName: 'Nina Park' },
    })
  })

  it('every outcome answers byte-for-byte the same, and only filtered ones ask nobody', async () => {
    const outcomes: Record<string, () => Promise<Response>> = {
      'right phrase': () => post(RIGHT),
      'wrong phrase': () => post({ ...RIGHT, phrase: 'letmein' }),
      blocked: () => {
        mockPrisma.blockedIdentity.findMany.mockResolvedValue([
          { kind: 'email', valueHmac: identityHmac('email', nina.email) },
        ] as never)
        return post(RIGHT)
      },
      'rate limited': () => {
        rateCount = 21
        return post(RIGHT)
      },
      'unmatched names': () => post({ ...RIGHT, knownMembers: ['Sar Smith', 'Jen S.'] }),
      'tie': () => {
        mockPrisma.user.findMany.mockResolvedValue([
          { id: 'a', name: 'Katherine Ng' },
          { id: 'b', name: 'Kate Moss' },
        ] as never)
        return post({ ...RIGHT, knownMembers: ['Kat', 'Jen S.'] })
      },
    }

    const seen: Record<string, Awaited<ReturnType<typeof snapshot>>> = {}
    const asked: Record<string, number> = {}
    for (const [label, run] of Object.entries(outcomes)) {
      vi.clearAllMocks()
      deferred = []
      seen[label] = await snapshot(await run())
      await runDeferred()
      asked[label] = mockNotify.mock.calls.length
      // Restore the defaults the next outcome expects.
      rateCount = 1
      mockPrisma.blockedIdentity.findMany.mockResolvedValue([] as never)
      mockPrisma.user.findMany.mockResolvedValue([
        { id: 'persona_l1', name: 'Kara Lee' },
        { id: 'persona_l2', name: 'Mia Chen' },
      ] as never)
    }

    const expected = seen['right phrase']
    expect(expected.body).toBe('{"stage":"request_pending"}')
    for (const label of Object.keys(outcomes)) expect(seen[label], label).toEqual(expected)
    expect(asked).toEqual({
      'right phrase': 1,
      'wrong phrase': 0,
      blocked: 0,
      'rate limited': 0,
      'unmatched names': 0,
      tie: 0,
    })
  })

  it('the response carries no member name, id or count', async () => {
    const body = await (await post({ ...RIGHT, knownMembers: ['Kara Lee', 'Mia Chen'] })).text()
    expect(body).toBe('{"stage":"request_pending"}')
    for (const leak of ['Kara', 'Mia', 'persona_', 'jc_', 'jr_', '2']) expect(body).not.toContain(leak)
  })

  it('keys the rate limit on the caller IP', async () => {
    await post(RIGHT)
    expect(mockPrisma.rateLimit.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ where: { key_windowStart: { key: 'join-request:ip:203.0.113.7', windowStart: expect.any(Date) } } }),
    )
  })

  it('a second submission is the same 202 and writes nothing', async () => {
    mockPrisma.joinRequest.findUnique.mockResolvedValue({ status: 'FILTERED' } as never)
    const res = await post(RIGHT)
    expect(await snapshot(res)).toMatchObject({ status: 202, body: '{"stage":"request_pending"}' })
    expect(mockPrisma.joinRequest.create).not.toHaveBeenCalled()
  })

  it('a caller not yet at needs_door gets a 202 no-op with their stage', async () => {
    mockAuthenticate.mockResolvedValue({ user: { ...nina, termsVersion: null }, via: 'bearer' } as never)
    const res = await post(RIGHT)
    expect(res.status).toBe(202)
    expect(await res.json()).toEqual({ stage: 'needs_terms' })
    expect(mockPrisma.joinRequest.create).not.toHaveBeenCalled()
  })

  it('409 needs_name for a caller at needs_door with no name, asking nobody (review of #147)', async () => {
    mockAuthenticate.mockResolvedValue({ user: { ...nina, name: null }, via: 'bearer' } as never)
    const res = await post(RIGHT)
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'needs_name' })
    expect(mockPrisma.joinRequest.create).not.toHaveBeenCalled()
  })

  it('400 missing_fields for an incomplete body', async () => {
    const res = await post({ phrase: 'babycakes', name: 'Nina Park', knownMembers: ['Kara Lee'] })
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'missing_fields' })
    expect(mockPrisma.joinRequest.create).not.toHaveBeenCalled()
  })

  it('400 missing_fields for a name that would put a link in the member text, and nothing is stored or sent', async () => {
    const res = await post({ ...RIGHT, name: 'Nina\nVisit evil.example/pay now' })
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'missing_fields' })
    expect(mockPrisma.joinRequest.create).not.toHaveBeenCalled()
    expect(mockPrisma.rateLimit.upsert).not.toHaveBeenCalled()
    for (const cb of deferred) await cb()
    expect(mockNotify).not.toHaveBeenCalled()
  })

  it('400 missing_fields for a body that is not JSON', async () => {
    const res = await POST(
      new Request('http://localhost:3000/api/v1/join-request', {
        method: 'POST',
        headers: { authorization: 'Bearer tok' },
        body: 'phrase=babycakes',
      }),
    )
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'missing_fields' })
  })

  it('400 same_names for one person named twice', async () => {
    const res = await post({ ...RIGHT, knownMembers: ['Kara Lee', 'kara lee'] })
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'same_names' })
  })

  it('401 when signed out', async () => {
    mockAuthenticate.mockResolvedValue(null)
    expect((await post(RIGHT)).status).toBe(401)
  })

  it('is never cached', async () => {
    expect((await post(RIGHT)).headers.get('cache-control')).toBe('private, no-store')
  })
})

describe('DELETE /api/v1/join-request (ADR 0119)', () => {
  function del(headers: Record<string, string> = {}) {
    return DELETE(
      new Request('http://localhost:3000/api/v1/join-request', {
        method: 'DELETE',
        headers: { authorization: 'Bearer tok', ...headers },
      }),
    )
  }

  const pendingRow = (status: string | null, joinRequestCount = 1) => ({
    status: 'PENDING',
    termsVersion: 1,
    joinRequestCount,
    joinRequest: status ? { status } : null,
  })

  beforeEach(() => {
    mockPrisma.user.findUnique.mockResolvedValue(pendingRow('CONFIRMING') as never)
    mockPrisma.joinRequest.deleteMany.mockResolvedValue({ count: 1 } as never)
    mockPrisma.user.updateMany.mockResolvedValue({ count: 0 } as never)
  })

  it('withdraws a pending request: 200 {stage: "needs_door"}, never cached', async () => {
    const res = await del()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ stage: 'needs_door' })
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(mockPrisma.joinRequest.deleteMany).toHaveBeenCalledWith({
      where: { requesterId: nina.id, status: { in: ['CONFIRMING', 'WITH_OWNER', 'FILTERED'] } },
    })
  })

  it('CONFIRMING, WITH_OWNER and FILTERED answer byte-for-byte the same (ADR 0037)', async () => {
    const seen: Awaited<ReturnType<typeof snapshot>>[] = []
    for (const status of ['CONFIRMING', 'WITH_OWNER', 'FILTERED']) {
      mockPrisma.user.findUnique.mockResolvedValue(pendingRow(status) as never)
      seen.push(await snapshot(await del()))
    }
    expect(seen[0].body).toBe('{"stage":"needs_door"}')
    expect(seen[1]).toEqual(seen[0])
    expect(seen[2]).toEqual(seen[0])
  })

  it('at the cap the refusal is the same for all three too, and nothing is deleted', async () => {
    const seen: Awaited<ReturnType<typeof snapshot>>[] = []
    for (const status of ['CONFIRMING', 'WITH_OWNER', 'FILTERED']) {
      mockPrisma.user.findUnique.mockResolvedValue(pendingRow(status, 3) as never)
      seen.push(await snapshot(await del()))
    }
    expect(seen[0].status).toBe(409)
    expect(JSON.parse(seen[0].body)).toEqual({ error: 'request_limit', message: expect.any(String) })
    expect(seen[1]).toEqual(seen[0])
    expect(seen[2]).toEqual(seen[0])
    expect(mockPrisma.joinRequest.deleteMany).not.toHaveBeenCalled()
  })

  it('a declined request is final: 409 not_pending with the stage', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(pendingRow('DECLINED') as never)
    const res = await del()
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'not_pending', stage: 'request_declined', message: expect.any(String) })
    expect(mockPrisma.joinRequest.deleteMany).not.toHaveBeenCalled()
  })

  it('401 when signed out', async () => {
    mockAuthenticate.mockResolvedValue(null)
    expect((await del()).status).toBe(401)
    expect(mockPrisma.joinRequest.deleteMany).not.toHaveBeenCalled()
  })

  it('401 signed_out for an account deleted while the call was in flight', async () => {
    vi.mocked(lockLiveUserForWrite).mockResolvedValue(false)
    const res = await del()
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'signed_out' })
  })
})
