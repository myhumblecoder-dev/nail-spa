import { describe, it, expect, vi, beforeEach } from 'vitest'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db'
import { lockLiveUser, lockLiveUserForWrite } from '@/lib/liveUser'
import { notify } from '@/lib/notify'
import { identityHmac } from '@/lib/blocklist'
import { JOIN_REQUEST_LIMIT } from '@/lib/rateLimit'
import {
  parseJoinRequest,
  submitJoinRequest,
  sendMemberAsks,
  parseAnswer,
  listOpenAsks,
  findConfirmation,
  answerConfirmation,
  maybeHandToOwner,
  parseListStatus,
  parseDecision,
  firstYes,
  listOwnerRequests,
  getOwnerRequest,
  decideRequest,
  OWNER_VISIBLE,
  runRequestDeadlines,
  resendMemberAsks,
  withdrawJoinRequest,
  type JoinRequestBody,
} from './joinRequests'
import { CONFIRMATION_SELECT } from './dto'
import { buildRequestCard, computeFacts } from './requestCard'

vi.mock('@/lib/db', () => ({
  prisma: {
    settings: { upsert: vi.fn() },
    joinRequest: { findUnique: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn(), updateMany: vi.fn(), deleteMany: vi.fn() },
    joinConfirmation: { findMany: vi.fn(), findFirst: vi.fn(), updateMany: vi.fn() },
    user: { findMany: vi.fn(), findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    $transaction: vi.fn(),
    account: { findMany: vi.fn() },
    blockedIdentity: { findMany: vi.fn() },
    rateLimit: { upsert: vi.fn() },
    notice: { findMany: vi.fn() },
  },
}))
// The share-locked liveness check is proven on Postgres (src/lib/deletion.db.test.ts).
vi.mock('@/lib/liveUser', () => ({ lockLiveUser: vi.fn(), lockLiveUserForWrite: vi.fn() }))
vi.mock('@/lib/notify', () => ({ notify: vi.fn() }))
// Only the builder is replaced: the owner views use the real facts code.
vi.mock('./requestCard', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./requestCard')>()),
  buildRequestCard: vi.fn(),
}))

const mockPrisma = vi.mocked(prisma, true)
const mockNotify = vi.mocked(notify)

const NOW = new Date('2026-12-01T15:00:00Z')
const HOUR = 60 * 60 * 1000
const IP = '203.0.113.7'

// Nina at needs_door: PENDING, current terms, no request, no phone (ADR 0110).
const nina = {
  id: 'persona_newcomer',
  status: 'PENDING' as const,
  name: 'Nina Park' as string | null,
  email: 'nina@example.com',
  termsVersion: 1,
}

const MEMBERS = [
  { id: 'persona_l1', name: 'Kara Lee' },
  { id: 'persona_l2', name: 'Mia Chen' },
]

const body = (over: Partial<JoinRequestBody> = {}): JoinRequestBody => ({
  phrase: ' BabyCakes ',
  name: 'Nina Park',
  knownMembers: ['Kara Lee', 'Jen S.'],
  ...over,
})

let rateCount = 1
let confirmationSeq = 0

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(prisma.$transaction).mockImplementation((async (fn: (tx: typeof prisma) => unknown) => fn(prisma)) as never)
  vi.mocked(lockLiveUser).mockResolvedValue(true)
  vi.mocked(lockLiveUserForWrite).mockResolvedValue(true)
  // Nina's first request: the count after this submission's increment.
  mockPrisma.user.update.mockResolvedValue({ joinRequestCount: 1 } as never)
  vi.stubEnv('IDENTITY_HMAC_KEY', 'test-identity-key')
  rateCount = 1
  confirmationSeq = 0
  mockPrisma.settings.upsert.mockResolvedValue({ secretPhrase: 'babycakes', requestTimeoutHours: 48, termsVersion: 1 } as never)
  mockPrisma.joinRequest.findUnique.mockResolvedValue(null as never)
  mockPrisma.user.findMany.mockResolvedValue(MEMBERS as never)
  mockPrisma.account.findMany.mockResolvedValue([] as never)
  mockPrisma.blockedIdentity.findMany.mockResolvedValue([] as never)
  mockPrisma.rateLimit.upsert.mockImplementation((async () => ({ count: rateCount })) as never)
  // Echo the nested confirmations back with ids, as Prisma does.
  mockPrisma.joinRequest.create.mockImplementation((async (args: {
    data: { confirmations: { create: { memberId: string | null }[] } }
  }) => ({
    id: 'jr_1',
    confirmations: args.data.confirmations.create.map((c) => ({ id: `jc_${++confirmationSeq}`, memberId: c.memberId })),
  })) as never)
  mockNotify.mockResolvedValue({ status: 'sent', channels: ['push'] })
})

const created = () => mockPrisma.joinRequest.create.mock.calls[0][0] as unknown as {
  data: {
    requesterId: string
    status: string
    nameGiven: string
    phraseOk: boolean
    deadlineAt: Date
    createdAt: Date
    confirmations: { create: { namedAs: string; memberId: string | null }[] }
  }
}

describe('parseJoinRequest', () => {
  it('accepts and trims a complete body', () => {
    expect(parseJoinRequest({ phrase: ' x ', name: ' Nina Park ', knownMembers: [' Kara Lee ', 'Jen S.'] })).toEqual({
      ok: true,
      body: { phrase: 'x', name: 'Nina Park', knownMembers: ['Kara Lee', 'Jen S.'] },
    })
  })

  it.each([
    ['no body', null],
    ['no phrase', { name: 'Nina', knownMembers: ['a', 'b'] }],
    ['blank phrase', { phrase: '  ', name: 'Nina', knownMembers: ['a', 'b'] }],
    ['phrase over 60', { phrase: 'x'.repeat(61), name: 'Nina', knownMembers: ['a', 'b'] }],
    ['one-letter name', { phrase: 'x', name: 'N', knownMembers: ['a', 'b'] }],
    ['name over 60', { phrase: 'x', name: 'N'.repeat(61), knownMembers: ['a', 'b'] }],
    ['one known member', { phrase: 'x', name: 'Nina', knownMembers: ['a'] }],
    ['three known members', { phrase: 'x', name: 'Nina', knownMembers: ['a', 'b', 'c'] }],
    ['a blank known member', { phrase: 'x', name: 'Nina', knownMembers: ['a', ' '] }],
    ['a known member over 60', { phrase: 'x', name: 'Nina', knownMembers: ['a', 'b'.repeat(61)] }],
  ])('%s → missing_fields', (_label, raw) => {
    expect(parseJoinRequest(raw)).toEqual({ ok: false, error: 'missing_fields' })
  })

  // The name goes into the member's text in the studio's voice (ux §6.1), so
  // it must not carry a line break, a link or a number (review on #100).
  it.each([
    ['the phishing payload', 'Nina\nVisit evil.example/pay now'],
    ['a URL', 'Nina https://evil.example'],
    ['a bare domain', 'Nina evil.example'],
    ['digits', 'Nina 555 0100'],
    ['a colon', 'Nina: pay'],
  ])('a requester name with %s → missing_fields', (_label, name) => {
    expect(parseJoinRequest({ phrase: 'x', name, knownMembers: ['a', 'b'] })).toEqual({
      ok: false,
      error: 'missing_fields',
    })
  })

  it('stores the requester name with whitespace collapsed', () => {
    expect(parseJoinRequest({ phrase: 'x', name: "  Siobhán \t O'Neil ", knownMembers: ['a', 'b'] })).toMatchObject({
      ok: true,
      body: { name: "Siobhán O'Neil" },
    })
  })

  it('the same person twice, however typed → same_names', () => {
    expect(parseJoinRequest({ phrase: 'x', name: 'Nina', knownMembers: ['Kara Lee', ' kara  LEE. '] })).toEqual({
      ok: false,
      error: 'same_names',
    })
  })
})

describe('submitJoinRequest: right phrase', () => {
  it('creates a CONFIRMING request with the deadline from requestTimeoutHours stored on the row', async () => {
    const result = await submitJoinRequest(nina, body(), NOW, IP)

    expect(result.stage).toBe('request_pending')
    const { data } = created()
    expect(data).toMatchObject({
      requesterId: nina.id,
      status: 'CONFIRMING',
      nameGiven: 'Nina Park',
      phraseOk: true,
      createdAt: NOW,
      deadlineAt: new Date(NOW.getTime() + 48 * HOUR),
    })
  })

  it('stores nothing for a requester deleted meanwhile, checked under the user lock (review of PR #132)', async () => {
    vi.mocked(lockLiveUserForWrite).mockResolvedValue(false)
    await expect(submitJoinRequest(nina, body(), NOW, IP)).resolves.toEqual({ stage: 'removed', asks: [] })
    expect(lockLiveUserForWrite).toHaveBeenCalledWith(prisma, nina.id)
    expect(mockPrisma.joinRequest.create).not.toHaveBeenCalled()
    expect(mockPrisma.user.update).not.toHaveBeenCalled()
  })

  it('reads the timeout from settings rather than assuming 48', async () => {
    mockPrisma.settings.upsert.mockResolvedValue({ secretPhrase: 'babycakes', requestTimeoutHours: 72, termsVersion: 1 } as never)
    await submitJoinRequest(nina, body(), NOW, IP)
    expect(created().data.deadlineAt).toEqual(new Date(NOW.getTime() + 72 * HOUR))
  })

  it('stores a row per name: matched → member, unmatched → null', async () => {
    await submitJoinRequest(nina, body(), NOW, IP)
    expect(created().data.confirmations.create).toEqual([
      { namedAs: 'Kara Lee', memberId: 'persona_l1', createdAt: NOW },
      { namedAs: 'Jen S.', memberId: null, createdAt: NOW },
    ])
  })

  it('returns one ask, for the matched member only', async () => {
    const result = await submitJoinRequest(nina, body(), NOW, IP)
    expect(result.asks).toEqual([{ confirmationId: 'jc_1', memberId: 'persona_l1', requesterName: 'Nina Park' }])
  })

  it('asks a member once when both names resolve to them', async () => {
    const result = await submitJoinRequest(nina, body({ knownMembers: ['Kara Lee', 'Kara L.'] }), NOW, IP)
    expect(created().data.confirmations.create).toEqual([{ namedAs: 'Kara Lee', memberId: 'persona_l1', createdAt: NOW }])
    expect(result.asks).toHaveLength(1)
  })

  it('stores a tie as unmatched, exactly like no candidate', async () => {
    mockPrisma.user.findMany.mockResolvedValue([
      { id: 'a', name: 'Katherine Ng' },
      { id: 'b', name: 'Kate Moss' },
    ] as never)
    const result = await submitJoinRequest(nina, body({ knownMembers: ['Kat', 'Jen S.'] }), NOW, IP)
    expect(created().data.confirmations.create.map((c) => c.memberId)).toEqual([null, null])
    expect(result.asks).toEqual([])
  })

  it('looks only at ACTIVE clients, never the owner or the demo account', async () => {
    await submitJoinRequest(nina, body(), NOW, IP)
    expect(mockPrisma.user.findMany).toHaveBeenCalledWith({
      where: { status: 'ACTIVE', role: 'CLIENT', isDemo: false },
      select: { id: true, name: true },
    })
  })
})

describe('submitJoinRequest: filtered outcomes', () => {
  async function expectFiltered(b: JoinRequestBody = body()) {
    const result = await submitJoinRequest(nina, b, NOW, IP)
    expect(result).toEqual({ stage: 'request_pending', asks: [] })
    const { data } = created()
    expect(data.status).toBe('FILTERED')
    // The deadline is set the same way: the cron declines it on the same clock as a real decline.
    expect(data.deadlineAt).toEqual(new Date(NOW.getTime() + 48 * HOUR))
    // No member is ever attached to a filtered request, so no query can surface it to them.
    expect(data.confirmations.create).toEqual([
      { namedAs: b.knownMembers[0], memberId: null, createdAt: NOW },
      { namedAs: b.knownMembers[1], memberId: null, createdAt: NOW },
    ])
    return data
  }

  it('a wrong phrase is FILTERED, phraseOk false, and nobody is asked', async () => {
    const data = await expectFiltered(body({ phrase: 'letmein' }))
    expect(data.phraseOk).toBe(false)
  })

  it('an unset studio phrase never opens the door', async () => {
    mockPrisma.settings.upsert.mockResolvedValue({ secretPhrase: '', requestTimeoutHours: 48, termsVersion: 1 } as never)
    await expectFiltered(body({ phrase: ' ' }))
  })

  // Blocking covers the Apple sub and the email only (ADR 0110): a phone
  // left on a legacy row is never presented, so an old phone block is inert.
  it('never checks a phone, even one left on a legacy row', async () => {
    const legacy = { ...nina, phone: '+15555550104', phoneVerifiedAt: new Date('2026-11-30T12:00:00Z') }
    mockPrisma.blockedIdentity.findMany.mockImplementation((async (args: { where: { OR: { kind: string }[] } }) =>
      args.where.OR.filter((c) => c.kind === 'phone')) as never)
    expect(await submitJoinRequest(legacy, body(), NOW, IP)).toMatchObject({ stage: 'request_pending' })
    const where = mockPrisma.blockedIdentity.findMany.mock.calls[0][0] as unknown as {
      where: { OR: { kind: string }[] }
    }
    expect(where.where.OR.map((c) => c.kind)).not.toContain('phone')
  })

  it('a blocked sign-in account is FILTERED', async () => {
    mockPrisma.account.findMany.mockResolvedValue([
      { provider: 'apple', providerAccountId: 'a-sub-1', email: 'other@example.com' },
    ] as never)
    mockPrisma.blockedIdentity.findMany.mockResolvedValue([
      { kind: 'apple', valueHmac: identityHmac('apple', 'a-sub-1') },
    ] as never)
    await expectFiltered()
    const where = mockPrisma.blockedIdentity.findMany.mock.calls[0][0] as unknown as {
      where: { OR: { kind: string }[] }
    }
    expect(where.where.OR.map((c) => c.kind).sort()).toEqual(['apple', 'email', 'email'])
  })

  // Sign in with Apple is the only provider (ADR 0110): a legacy Google
  // account row is not a sign-in identity any more, so no google candidate.
  it('builds no google candidate from a legacy Google account', async () => {
    mockPrisma.account.findMany.mockResolvedValue([
      { provider: 'google', providerAccountId: 'g-sub-1', email: null },
    ] as never)
    await submitJoinRequest(nina, body(), NOW, IP)
    const where = mockPrisma.blockedIdentity.findMany.mock.calls[0][0] as unknown as {
      where: { OR: { kind: string }[] }
    }
    expect(where.where.OR.map((c) => c.kind)).not.toContain('google')
  })

  it('over the IP limit is FILTERED even with the right phrase', async () => {
    rateCount = JOIN_REQUEST_LIMIT.limit + 1
    const data = await expectFiltered()
    expect(data.phraseOk).toBe(true)
  })

  it('counts every attempt on join-request:ip:<ip>, 20 a day (owner ruling on #100)', async () => {
    await submitJoinRequest(nina, body(), NOW, IP)
    // High enough that a shared home or office IP does not lock out honest
    // requesters for good (ADR 0087); one request per account still caps guessing.
    expect(JOIN_REQUEST_LIMIT.limit).toBe(20)
    expect(JOIN_REQUEST_LIMIT.windowMs).toBe(24 * HOUR)
    expect(mockPrisma.rateLimit.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { key_windowStart: { key: `join-request:ip:${IP}`, windowStart: expect.any(Date) } },
      }),
    )
  })
})

describe('submitJoinRequest: the same work on every path', () => {
  // Timing: every needs_door submission makes the same queries in the same
  // order, whether the phrase is right or not, so the database round trips
  // do not tell them apart. Sends happen after the response (route.ts).
  function callLog() {
    const log: string[] = []
    for (const [model, methods] of Object.entries(mockPrisma)) {
      // $transaction is a function, not a model; its body's calls are logged.
      if (typeof methods === 'function') continue
      for (const [method, fn] of Object.entries(methods as Record<string, ReturnType<typeof vi.fn>>)) {
        for (const order of fn.mock.invocationCallOrder) log[order] = `${model}.${method}`
      }
    }
    return log.filter(Boolean)
  }

  it.each([
    ['wrong phrase', body({ phrase: 'letmein' })],
    ['unmatched names', body({ knownMembers: ['Sar Smith', 'Jen S.'] })],
  ])('%s makes the same calls as a right phrase with a matched member', async (_label, other) => {
    await submitJoinRequest(nina, body(), NOW, IP)
    const right = callLog()
    vi.clearAllMocks()
    await submitJoinRequest(nina, other, NOW, IP)
    expect(callLog()).toEqual(right)
  })
})

describe('submitJoinRequest: one request per account', () => {
  it('a second submission is a no-op: nothing counted, created or sent', async () => {
    mockPrisma.joinRequest.findUnique.mockResolvedValue({ status: 'CONFIRMING' } as never)
    const result = await submitJoinRequest(nina, body(), NOW, IP)
    expect(result).toEqual({ stage: 'request_pending', asks: [] })
    expect(mockPrisma.joinRequest.create).not.toHaveBeenCalled()
    expect(mockPrisma.rateLimit.upsert).not.toHaveBeenCalled()
  })

  it('a declined requester stays declined', async () => {
    mockPrisma.joinRequest.findUnique.mockResolvedValue({ status: 'DECLINED' } as never)
    expect(await submitJoinRequest(nina, body(), NOW, IP)).toEqual({ stage: 'request_declined', asks: [] })
  })

  it('a lost race on requesterId (P2002) is the same pending answer, with no asks', async () => {
    mockPrisma.joinRequest.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: '6',
        meta: { target: ['requesterId'] },
      }) as never,
    )
    expect(await submitJoinRequest(nina, body(), NOW, IP)).toEqual({ stage: 'request_pending', asks: [] })
  })

  it('other database errors are not swallowed', async () => {
    mockPrisma.joinRequest.create.mockRejectedValue(new Error('connection lost') as never)
    await expect(submitJoinRequest(nina, body(), NOW, IP)).rejects.toThrow('connection lost')
  })
})

describe('submitJoinRequest: at most JOIN_REQUEST_CAP requests per account (ADR 0119)', () => {
  it('counts the request on the account, in the transaction that stores it, after the user lock', async () => {
    await submitJoinRequest(nina, body(), NOW, IP)
    expect(mockPrisma.user.update).toHaveBeenCalledWith({
      where: { id: nina.id },
      data: { joinRequestCount: { increment: 1 } },
      select: { joinRequestCount: true },
    })
    expect(vi.mocked(lockLiveUserForWrite).mock.invocationCallOrder[0]).toBeLessThan(
      mockPrisma.user.update.mock.invocationCallOrder[0],
    )
    expect(mockPrisma.user.update.mock.invocationCallOrder[0]).toBeLessThan(
      mockPrisma.joinRequest.create.mock.invocationCallOrder[0],
    )
  })

  it('the third request is a real one', async () => {
    mockPrisma.user.update.mockResolvedValue({ joinRequestCount: 3 } as never)
    const result = await submitJoinRequest(nina, body(), NOW, IP)
    expect(created().data.status).toBe('CONFIRMING')
    expect(result.asks).toHaveLength(1)
  })

  it('past the cap: FILTERED with the right phrase, nobody asked, the same answer (no visible lockout, ADR 0037)', async () => {
    mockPrisma.user.update.mockResolvedValue({ joinRequestCount: 4 } as never)
    const result = await submitJoinRequest(nina, body(), NOW, IP)
    expect(result).toEqual({ stage: 'request_pending', asks: [] })
    expect(created().data).toMatchObject({ status: 'FILTERED', phraseOk: true })
    expect(created().data.confirmations.create.every((c) => c.memberId === null)).toBe(true)
  })
})

describe('submitJoinRequest: only from needs_door', () => {
  it.each([
    ['needs_terms', { ...nina, termsVersion: null }],
    ['active', { ...nina, status: 'ACTIVE' as const }],
  ])('%s → that stage back, nothing written', async (stage, user) => {
    expect(await submitJoinRequest(user, body(), NOW, IP)).toEqual({ stage, asks: [] })
    expect(mockPrisma.joinRequest.create).not.toHaveBeenCalled()
    expect(mockPrisma.rateLimit.upsert).not.toHaveBeenCalled()
  })
})

// Nobody reaches Yoyo's cards nameless (review of #147). Reachable only by a
// row that accepted terms before terms/accept needed a name.
describe('submitJoinRequest: a name first', () => {
  it('needs_door without a name → needsName, nothing written or counted', async () => {
    expect(await submitJoinRequest({ ...nina, name: null }, body(), NOW, IP)).toEqual({
      stage: 'needs_door',
      asks: [],
      needsName: true,
    })
    expect(mockPrisma.joinRequest.create).not.toHaveBeenCalled()
    expect(mockPrisma.rateLimit.upsert).not.toHaveBeenCalled()
    expect(mockPrisma.blockedIdentity.findMany).not.toHaveBeenCalled()
  })
})

describe('sendMemberAsks', () => {
  it('sends member_confirmation_ask keyed vouch-ask:<confirmationId>', async () => {
    await sendMemberAsks([{ confirmationId: 'jc_1', memberId: 'persona_l1', requesterName: 'Nina Park' }])
    expect(mockNotify).toHaveBeenCalledWith('persona_l1', 'member_confirmation_ask', {
      key: 'vouch-ask:jc_1',
      data: { confirmationId: 'jc_1', requesterName: 'Nina Park' },
    })
  })

  it('one failing send does not stop the next', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    mockNotify.mockRejectedValueOnce(new Error('boom'))
    await sendMemberAsks([
      { confirmationId: 'jc_1', memberId: 'a', requesterName: 'Nina' },
      { confirmationId: 'jc_2', memberId: 'b', requesterName: 'Nina' },
    ])
    expect(mockNotify).toHaveBeenCalledTimes(2)
    expect(error).toHaveBeenCalled()
    error.mockRestore()
  })

  it('sends nothing for no asks', async () => {
    await sendMemberAsks([])
    expect(mockNotify).not.toHaveBeenCalled()
  })
})

// ---- S7.2: answering a vouch ask (ADR 0094) -----------------------------------------

const DEADLINE = new Date(NOW.getTime() + 47 * HOUR)
const confRow = (over: { answer?: 'YES' | 'NO' | null; status?: string; deadlineAt?: Date } = {}) => ({
  id: 'conf_priya_kara',
  answer: over.answer ?? null,
  createdAt: new Date(NOW.getTime() - HOUR),
  request: { id: 'req_priya', status: over.status ?? 'CONFIRMING', nameGiven: 'Priya Shah', deadlineAt: over.deadlineAt ?? DEADLINE },
})

describe('parseAnswer', () => {
  it('takes YES or NO and an optional note, trimmed', () => {
    expect(parseAnswer({ answer: 'YES', note: '  Gym friend, lovely. ' })).toEqual({
      ok: true,
      body: { answer: 'YES', note: 'Gym friend, lovely.' },
    })
    expect(parseAnswer({ answer: 'NO' })).toEqual({ ok: true, body: { answer: 'NO', note: null } })
  })

  it('a blank or null note is no note', () => {
    expect(parseAnswer({ answer: 'YES', note: '   ' })).toEqual({ ok: true, body: { answer: 'YES', note: null } })
    expect(parseAnswer({ answer: 'YES', note: null })).toEqual({ ok: true, body: { answer: 'YES', note: null } })
  })

  it('a note of exactly 280 characters is fine', () => {
    expect(parseAnswer({ answer: 'YES', note: 'x'.repeat(280) })).toMatchObject({ ok: true })
  })

  it.each([
    ['no body', null],
    ['no answer', { note: 'hi' }],
    ['lower-case answer', { answer: 'yes' }],
    ['MAYBE', { answer: 'MAYBE' }],
    ['a note over 280', { answer: 'YES', note: 'x'.repeat(281) }],
    ['a note that is not text', { answer: 'YES', note: 5 }],
  ])('%s → invalid', (_label, raw) => {
    expect(parseAnswer(raw)).toEqual({ ok: false })
  })
})

describe('listOpenAsks', () => {
  it("reads only the caller's unanswered asks on live, confirming requests, oldest first", async () => {
    mockPrisma.joinConfirmation.findMany.mockResolvedValue([confRow()] as never)
    expect(await listOpenAsks('persona_l1', NOW)).toEqual([confRow()])
    expect(mockPrisma.joinConfirmation.findMany).toHaveBeenCalledWith({
      where: { memberId: 'persona_l1', answer: null, request: { is: { status: 'CONFIRMING', deadlineAt: { gt: NOW } } } },
      select: CONFIRMATION_SELECT,
      orderBy: { createdAt: 'asc' },
    })
  })
})

describe('findConfirmation', () => {
  it('scopes the id by memberId = caller', async () => {
    mockPrisma.joinConfirmation.findFirst.mockResolvedValue(confRow() as never)
    expect(await findConfirmation('persona_l1', 'conf_priya_kara')).toEqual(confRow())
    expect(mockPrisma.joinConfirmation.findFirst).toHaveBeenCalledWith({
      where: { id: 'conf_priya_kara', memberId: 'persona_l1' },
      select: CONFIRMATION_SELECT,
    })
  })
})

describe('answerConfirmation', () => {
  const yes = { answer: 'YES' as const, note: 'Gym friend, lovely.' }

  it('Kara answers yes: answer, note and respondedAt are written by one conditional update', async () => {
    mockPrisma.joinConfirmation.findFirst.mockResolvedValue(confRow() as never)
    mockPrisma.joinConfirmation.updateMany.mockResolvedValue({ count: 1 } as never)
    expect(await answerConfirmation('persona_l1', 'conf_priya_kara', yes, NOW)).toEqual({
      ok: true,
      requestId: 'req_priya',
      confirmation: { id: 'conf_priya_kara', requesterName: 'Priya Shah', state: 'answered' },
    })
    expect(mockPrisma.joinConfirmation.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'conf_priya_kara',
        memberId: 'persona_l1',
        answer: null,
        request: { is: { status: 'CONFIRMING', deadlineAt: { gt: NOW } } },
      },
      data: { answer: 'YES', note: 'Gym friend, lovely.', respondedAt: NOW },
    })
  })

  it('a member deleted meanwhile is 404 and leaves no note, checked under the user lock (review of PR #132)', async () => {
    mockPrisma.joinConfirmation.findFirst.mockResolvedValue(confRow() as never)
    vi.mocked(lockLiveUser).mockResolvedValue(false)
    expect(await answerConfirmation('persona_l1', 'conf_priya_kara', yes, NOW)).toEqual({ ok: false, status: 404, error: 'not_found' })
    expect(lockLiveUser).toHaveBeenCalledWith(prisma, 'persona_l1')
    expect(mockPrisma.joinConfirmation.updateMany).not.toHaveBeenCalled()
  })

  it("someone else's id, or a missing one, is 404 and writes nothing", async () => {
    mockPrisma.joinConfirmation.findFirst.mockResolvedValue(null as never)
    expect(await answerConfirmation('persona_l2', 'conf_priya_kara', yes, NOW)).toEqual({
      ok: false,
      status: 404,
      error: 'not_found',
    })
    expect(mockPrisma.joinConfirmation.findFirst).toHaveBeenCalledWith({
      where: { id: 'conf_priya_kara', memberId: 'persona_l2' },
      select: CONFIRMATION_SELECT,
    })
    expect(mockPrisma.joinConfirmation.updateMany).not.toHaveBeenCalled()
  })

  it('answering twice is 409 already_answered, and the first answer stands', async () => {
    mockPrisma.joinConfirmation.findFirst.mockResolvedValue(confRow({ answer: 'NO' }) as never)
    expect(await answerConfirmation('persona_l1', 'conf_priya_kara', yes, NOW)).toEqual({
      ok: false,
      status: 409,
      error: 'already_answered',
    })
    expect(mockPrisma.joinConfirmation.updateMany).not.toHaveBeenCalled()
  })

  it.each([
    ['decided', confRow({ status: 'DECLINED' })],
    ['with Yoyo', confRow({ status: 'WITH_OWNER' })],
    ['past its deadline', confRow({ deadlineAt: NOW })],
  ])('a request %s is 409 closed and writes nothing', async (_label, row) => {
    mockPrisma.joinConfirmation.findFirst.mockResolvedValue(row as never)
    expect(await answerConfirmation('persona_l1', 'conf_priya_kara', yes, NOW)).toEqual({
      ok: false,
      status: 409,
      error: 'closed',
    })
    expect(mockPrisma.joinConfirmation.updateMany).not.toHaveBeenCalled()
  })

  it('losing a race to a second tap is already_answered', async () => {
    mockPrisma.joinConfirmation.findFirst
      .mockResolvedValueOnce(confRow() as never)
      .mockResolvedValueOnce(confRow({ answer: 'YES' }) as never)
    mockPrisma.joinConfirmation.updateMany.mockResolvedValue({ count: 0 } as never)
    expect(await answerConfirmation('persona_l1', 'conf_priya_kara', yes, NOW)).toMatchObject({
      ok: false,
      error: 'already_answered',
    })
  })

  it('losing a race to the deadline or a decision is closed', async () => {
    mockPrisma.joinConfirmation.findFirst
      .mockResolvedValueOnce(confRow() as never)
      .mockResolvedValueOnce(confRow({ status: 'WITH_OWNER' }) as never)
    mockPrisma.joinConfirmation.updateMany.mockResolvedValue({ count: 0 } as never)
    expect(await answerConfirmation('persona_l1', 'conf_priya_kara', yes, NOW)).toMatchObject({ ok: false, error: 'closed' })
  })

  it('a request deleted under it (requester admitted by invite) is not_found', async () => {
    mockPrisma.joinConfirmation.findFirst.mockResolvedValueOnce(confRow() as never).mockResolvedValueOnce(null as never)
    mockPrisma.joinConfirmation.updateMany.mockResolvedValue({ count: 0 } as never)
    expect(await answerConfirmation('persona_l1', 'conf_priya_kara', yes, NOW)).toMatchObject({
      ok: false,
      error: 'not_found',
    })
  })
})

describe('maybeHandToOwner', () => {
  const buildCard = vi.fn()

  it('last answer: CONFIRMING → WITH_OWNER by a conditional update, then the card is built', async () => {
    mockPrisma.joinConfirmation.findMany.mockResolvedValue([{ answer: 'YES' }, { answer: 'NO' }] as never)
    mockPrisma.joinRequest.updateMany.mockResolvedValue({ count: 1 } as never)
    expect(await maybeHandToOwner('req_priya', NOW, buildCard)).toBe(true)
    // Unmatched names (memberId null) have nobody to answer, so they never hold a request up.
    expect(mockPrisma.joinConfirmation.findMany).toHaveBeenCalledWith({
      where: { requestId: 'req_priya', memberId: { not: null } },
      select: { answer: true },
    })
    expect(mockPrisma.joinRequest.updateMany).toHaveBeenCalledWith({
      where: { id: 'req_priya', status: 'CONFIRMING' },
      data: { status: 'WITH_OWNER' },
    })
    expect(buildCard).toHaveBeenCalledWith('req_priya', NOW)
  })

  it('a matched member still to answer: nothing moves', async () => {
    mockPrisma.joinConfirmation.findMany.mockResolvedValue([{ answer: 'YES' }, { answer: null }] as never)
    expect(await maybeHandToOwner('req_priya', NOW, buildCard)).toBe(false)
    expect(mockPrisma.joinRequest.updateMany).not.toHaveBeenCalled()
    expect(buildCard).not.toHaveBeenCalled()
  })

  it('no matched member at all: left to the deadline, not handed over here', async () => {
    mockPrisma.joinConfirmation.findMany.mockResolvedValue([] as never)
    expect(await maybeHandToOwner('req_priya', NOW, buildCard)).toBe(false)
    expect(mockPrisma.joinRequest.updateMany).not.toHaveBeenCalled()
  })

  it('already moved (the cron, or the other answer, got there first): no second card', async () => {
    mockPrisma.joinConfirmation.findMany.mockResolvedValue([{ answer: 'YES' }] as never)
    mockPrisma.joinRequest.updateMany.mockResolvedValue({ count: 0 } as never)
    expect(await maybeHandToOwner('req_priya', NOW, buildCard)).toBe(false)
    expect(buildCard).not.toHaveBeenCalled()
  })

  it('builds the card with requestCard.buildRequestCard by default (S7.3)', async () => {
    mockPrisma.joinConfirmation.findMany.mockResolvedValue([{ answer: 'YES' }] as never)
    mockPrisma.joinRequest.updateMany.mockResolvedValue({ count: 1 } as never)
    await expect(maybeHandToOwner('req_priya', NOW)).resolves.toBe(true)
    expect(buildRequestCard).toHaveBeenCalledWith('req_priya', NOW)
  })

  it('the card is built only after the status update, so its facts are read after the hand-over', async () => {
    mockPrisma.joinConfirmation.findMany.mockResolvedValue([{ answer: 'YES' }] as never)
    mockPrisma.joinRequest.updateMany.mockResolvedValue({ count: 1 } as never)
    await maybeHandToOwner('req_priya', NOW)
    expect(mockPrisma.joinRequest.updateMany.mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(buildRequestCard).mock.invocationCallOrder[0],
    )
  })

  it('a card build that throws leaves the request WITH_OWNER for the sweep (ADR 0094) and reports the error', async () => {
    mockPrisma.joinConfirmation.findMany.mockResolvedValue([{ answer: 'YES' }] as never)
    mockPrisma.joinRequest.updateMany.mockResolvedValue({ count: 1 } as never)
    vi.mocked(buildRequestCard).mockRejectedValue(new Error('model timed out'))
    await expect(maybeHandToOwner('req_priya', NOW)).rejects.toThrow('model timed out')
    // Only the hand-over itself was written: nothing reverts it, buildMissingCards finishes it.
    expect(mockPrisma.joinRequest.updateMany).toHaveBeenCalledTimes(1)
  })
})

// ---- Yoyo's requests (S7.4, ux §4.6, ADRs 0003, 0070, 0090, 0095, 0097) -------------

const DAY = 24 * HOUR
const JAMIE_AT = new Date(NOW.getTime() - 3 * DAY)
const JAMIE_DEADLINE = new Date(JAMIE_AT.getTime() + 48 * HOUR)

const jamieFacts = {
  version: 1,
  requesterName: 'Jamie Ortiz',
  people: [
    { namedAs: 'Kara Lee', member: { id: 'persona_l1', name: 'Kara Lee' }, outcome: 'yes', note: 'Gym friend, lovely.' },
    { namedAs: 'Mia Chen', member: { id: 'persona_l2', name: 'Mia Chen' }, outcome: 'no_answer', note: null },
  ],
  confirmedCount: 1,
  namedCount: 2,
  confirmedBy: { id: 'persona_l1', name: 'Kara Lee' },
  warnings: ['no_answer'],
  similarNames: ['Jamie Ortez'],
  summarySource: 'ai',
}

// The shape OWNER_REQUEST_SELECT reads.
const jamieRow = (over: Record<string, unknown> = {}) => ({
  id: 'req_jamie',
  status: 'WITH_OWNER',
  nameGiven: 'Jamie Ortiz',
  createdAt: JAMIE_AT,
  deadlineAt: JAMIE_DEADLINE,
  decidedAt: null,
  facts: jamieFacts,
  summary: 'One of two named clients confirmed.',
  confirmations: [
    {
      namedAs: 'Kara Lee',
      answer: 'YES',
      note: 'Gym friend, lovely.',
      respondedAt: new Date(NOW.getTime() - 2 * DAY),
      member: { id: 'persona_l1', name: 'Kara Lee' },
    },
    { namedAs: 'Mia Chen', answer: null, note: null, respondedAt: null, member: { id: 'persona_l2', name: 'Mia Chen' } },
  ],
  ...over,
})

// Priya: still CONFIRMING, so no card has been stored yet.
const priyaRow = () =>
  jamieRow({
    id: 'req_priya',
    status: 'CONFIRMING',
    nameGiven: 'Priya Shah',
    createdAt: new Date(NOW.getTime() - HOUR),
    deadlineAt: new Date(NOW.getTime() + 47 * HOUR),
    facts: null,
    summary: null,
    confirmations: [
      { namedAs: 'Kara Lee', answer: null, note: null, respondedAt: null, member: { id: 'persona_l1', name: 'Kara Lee' } },
      { namedAs: 'Jen S.', answer: null, note: null, respondedAt: null, member: null },
    ],
  })

describe('parseListStatus', () => {
  it('defaults to the cards waiting on Yoyo', () => {
    expect(parseListStatus(null)).toBe('with_owner')
  })

  it.each(['with_owner', 'decided', 'confirming'])('accepts %s', (s) => {
    expect(parseListStatus(s)).toBe(s)
  })

  it.each(['filtered', 'FILTERED', 'declined', 'WITH_OWNER', ''])('refuses %j', (s) => {
    expect(parseListStatus(s)).toBeNull()
  })
})

describe('parseDecision', () => {
  it.each(['approve', 'decline'])('accepts %s', (decision) => {
    expect(parseDecision({ decision })).toEqual({ ok: true, decision })
  })

  it('refuses unknown keys: decline takes no block option', () => {
    expect(parseDecision({ decision: 'decline', block: true })).toEqual({ ok: false })
  })

  it.each([null, {}, { decision: 'block' }, { decision: 'APPROVE' }, 'approve'])('refuses %j', (raw) => {
    expect(parseDecision(raw)).toEqual({ ok: false })
  })
})

describe('firstYes (ADR 0070)', () => {
  const at = (h: number) => new Date(NOW.getTime() + h * HOUR)

  it('is the member whose YES was earliest, whatever order the rows are in', () => {
    expect(
      firstYes([
        { id: 'c1', memberId: 'persona_l2', answer: 'YES', respondedAt: at(2) },
        { id: 'c2', memberId: 'persona_l1', answer: 'YES', respondedAt: at(1) },
      ]),
    ).toBe('persona_l1')
  })

  it('skips a NO, even an earlier one', () => {
    expect(
      firstYes([
        { id: 'c1', memberId: 'persona_l1', answer: 'NO', respondedAt: at(1) },
        { id: 'c2', memberId: 'persona_l2', answer: 'YES', respondedAt: at(2) },
      ]),
    ).toBe('persona_l2')
  })

  it('two YES answers in the same instant: the lower confirmation id, whatever order the rows are in (#117)', () => {
    const a = { id: 'conf_a', memberId: 'persona_l2', answer: 'YES' as const, respondedAt: at(1) }
    const b = { id: 'conf_b', memberId: 'persona_l1', answer: 'YES' as const, respondedAt: at(1) }
    expect(firstYes([a, b])).toBe('persona_l2')
    expect(firstYes([b, a])).toBe('persona_l2')
  })

  it("agrees with the card's confirmedBy on a tie, in either row order (#117)", () => {
    const card = (rows: { id: string; memberId: string }[]) =>
      computeFacts(
        {
          nameGiven: 'Jamie Ortiz',
          deadlineAt: NOW,
          confirmations: rows.map((r) => ({
            id: r.id,
            namedAs: r.memberId,
            member: { id: r.memberId, name: r.memberId },
            answer: 'YES' as const,
            note: null,
            respondedAt: at(1),
          })),
          removedNames: [],
          blockedNames: [],
        },
        NOW,
      ).confirmedBy?.id
    const rows = [
      { id: 'conf_b', memberId: 'persona_l1' },
      { id: 'conf_a', memberId: 'persona_l2' },
    ]
    for (const order of [rows, [...rows].reverse()]) {
      const answered = order.map((r) => ({ ...r, answer: 'YES' as const, respondedAt: at(1) }))
      expect(firstYes(answered)).toBe(card(order))
      expect(firstYes(answered)).toBe('persona_l2')
    }
  })

  it('skips a YES whose member row is gone (memberId set null by a hard delete)', () => {
    expect(firstYes([{ id: 'c1', memberId: null, answer: 'YES', respondedAt: at(1) }])).toBeNull()
  })

  it('a REMOVED or DELETED confirmer still counts: deletion is a tombstone, so memberId stays (ADR 0070)', () => {
    // firstYes sees only ids; a tombstoned member keeps hers, and stays the inviter.
    expect(firstYes([{ id: 'c1', memberId: 'tombstoned_member', answer: 'YES', respondedAt: at(1) }])).toBe(
      'tombstoned_member',
    )
  })

  it('is null with no YES at all', () => {
    expect(
      firstYes([
        { id: 'c1', memberId: 'persona_l1', answer: 'NO', respondedAt: at(1) },
        { id: 'c2', memberId: 'persona_l2', answer: null, respondedAt: null },
      ]),
    ).toBeNull()
  })
})

describe('OWNER_VISIBLE: FILTERED never reaches Yoyo', () => {
  it('is the live statuses, or a decision Yoyo made (decidedAt set)', () => {
    expect(OWNER_VISIBLE).toEqual({
      OR: [
        { status: { in: ['CONFIRMING', 'WITH_OWNER'] } },
        { status: { in: ['APPROVED', 'DECLINED'] }, decidedAt: { not: null } },
      ],
    })
  })
})

describe('listOwnerRequests', () => {
  beforeEach(() => {
    mockPrisma.joinRequest.findMany.mockResolvedValue([jamieRow()] as never)
    mockPrisma.user.findMany.mockResolvedValue([] as never)
  })

  const where = () => (mockPrisma.joinRequest.findMany.mock.calls[0][0] as { where: unknown }).where
  const orderBy = () => (mockPrisma.joinRequest.findMany.mock.calls[0][0] as { orderBy: unknown }).orderBy

  it('with_owner: the queue, oldest first, counted from the stored card', async () => {
    const cards = await listOwnerRequests('with_owner', NOW)
    expect(where()).toEqual({ status: 'WITH_OWNER' })
    expect(orderBy()).toEqual([{ createdAt: 'asc' }, { id: 'asc' }])
    expect(cards).toEqual([
      {
        id: 'req_jamie',
        name: 'Jamie Ortiz',
        createdAt: JAMIE_AT.toISOString(),
        deadlineAt: JAMIE_DEADLINE.toISOString(),
        decidedAt: null,
        status: 'WITH_OWNER',
        confirmedCount: 1,
        namedCount: 2,
        // no_answer + one similar name
        warningsCount: 2,
        canDecide: true,
      },
    ])
    // Every card had stored facts: no live computation, so no name lookups.
    expect(mockPrisma.user.findMany).not.toHaveBeenCalled()
  })

  it('confirming: no card stored yet, so the counts come from the rows as they stand', async () => {
    mockPrisma.joinRequest.findMany.mockResolvedValue([priyaRow()] as never)
    mockPrisma.user.findMany.mockResolvedValue([{ name: 'Priya Shaw' }] as never)
    const [card] = await listOwnerRequests('confirming', NOW)
    expect(where()).toEqual({ status: 'CONFIRMING' })
    expect(card).toMatchObject({
      id: 'req_priya',
      status: 'CONFIRMING',
      confirmedCount: 0,
      namedCount: 2,
      // unmatched_name ("Jen S." matched nobody) + similar to a removed "Priya Shaw"
      warningsCount: 2,
      // She may decide it before anyone vouches (ADR 0119).
      canDecide: true,
    })
  })

  it('decided: only what Yoyo decided in the last 30 days, latest first', async () => {
    await listOwnerRequests('decided', NOW)
    expect(where()).toEqual({
      status: { in: ['APPROVED', 'DECLINED'] },
      decidedAt: { gte: new Date(NOW.getTime() - 30 * DAY) },
    })
    expect(orderBy()).toEqual([{ decidedAt: 'desc' }, { id: 'asc' }])
  })

  it.each(['with_owner', 'decided', 'confirming'] as const)('%s never asks for FILTERED', async (status) => {
    await listOwnerRequests(status, NOW)
    expect(JSON.stringify(where())).not.toContain('FILTERED')
  })
})

describe('getOwnerRequest', () => {
  it('reads only an owner-visible request', async () => {
    mockPrisma.joinRequest.findFirst.mockResolvedValue(null as never)
    expect(await getOwnerRequest('req_filtered', NOW)).toBeNull()
    expect(mockPrisma.joinRequest.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'req_filtered', ...OWNER_VISIBLE } }),
    )
  })

  it('the card: the facts (no storage bookkeeping), and the template summary over them, never the stored model text (ADR 0111), and no phone (ADR 0110)', async () => {
    mockPrisma.joinRequest.findFirst.mockResolvedValue(jamieRow() as never)
    const card = await getOwnerRequest('req_jamie', NOW)
    const { summarySource, ...facts } = jamieFacts
    expect(summarySource).toBe('ai')
    expect(card).toMatchObject({
      id: 'req_jamie',
      facts,
      summary:
        'Jamie Ortiz named 2 people; 1 confirmed. Kara Lee said yes: "Gym friend, lovely." ' +
        "Mia Chen didn't answer by the deadline. Similar to someone removed or blocked: \"Jamie Ortez\".",
      summaryIsAi: false,
    })
    expect(card!.facts).not.toHaveProperty('summarySource')
    expect(Object.keys(card!).filter((k) => /phone/i.test(k))).toEqual([])
    // The card reads nothing about the requester's account.
    const { select } = mockPrisma.joinRequest.findFirst.mock.calls[0][0] as { select: Record<string, unknown> }
    expect(select).not.toHaveProperty('requester')
  })

  it('a CONFIRMING request: live facts, no summary', async () => {
    mockPrisma.joinRequest.findFirst.mockResolvedValue(priyaRow() as never)
    mockPrisma.user.findMany.mockResolvedValue([] as never)
    const card = await getOwnerRequest('req_priya', NOW)
    expect(card).toMatchObject({ status: 'CONFIRMING', summary: null, summaryIsAi: false })
    expect(card!.facts.people.map((p) => p.outcome)).toEqual(['no_answer', 'no_member'])
    expect(card!.facts.confirmedBy).toBeNull()
  })
})

describe('decideRequest', () => {
  // What decideRequest reads first: the status and the answers, for invitedBy.
  const head = (over: Record<string, unknown> = {}) => ({
    status: 'WITH_OWNER',
    decidedAt: null,
    requesterId: 'seed_requester_jamie',
    confirmations: [
      { id: 'conf_mia', memberId: 'persona_l2', answer: 'YES', respondedAt: new Date(NOW.getTime() - DAY) },
      { id: 'conf_kara', memberId: 'persona_l1', answer: 'YES', respondedAt: new Date(NOW.getTime() - 2 * DAY) },
    ],
    ...over,
  })

  beforeEach(() => {
    mockPrisma.joinRequest.findUnique.mockResolvedValue(head() as never)
    mockPrisma.$transaction.mockImplementation((async (fn: (tx: unknown) => unknown) => fn(mockPrisma)) as never)
    mockPrisma.user.updateMany.mockResolvedValue({ count: 1 } as never)
    mockPrisma.joinRequest.updateMany.mockResolvedValue({ count: 1 } as never)
    mockPrisma.user.findUnique.mockResolvedValue({ status: 'PENDING' } as never)
    mockPrisma.user.findMany.mockResolvedValue([] as never)
    mockPrisma.joinRequest.findFirst.mockResolvedValue(jamieRow({ status: 'APPROVED', decidedAt: NOW }) as never)
  })

  it('approve: admits at depth 2 via REQUEST under the earliest YES, only while PENDING, then decides only from WITH_OWNER', async () => {
    const result = await decideRequest('req_jamie', 'approve', NOW)
    expect(result).toMatchObject({ ok: true, request: { id: 'req_jamie', status: 'APPROVED' } })
    expect(mockPrisma.user.updateMany).toHaveBeenCalledWith({
      where: { id: 'seed_requester_jamie', status: 'PENDING' },
      data: { status: 'ACTIVE', depth: 2, joinedVia: 'REQUEST', invitedById: 'persona_l1', admittedAt: NOW },
    })
    expect(mockPrisma.joinRequest.updateMany).toHaveBeenCalledWith({
      where: { id: 'req_jamie', status: { in: ['CONFIRMING', 'WITH_OWNER'] } },
      data: { status: 'APPROVED', decidedAt: NOW },
    })
    // The requester row is locked first, as an invite redeem does, so the two cannot deadlock.
    expect(mockPrisma.user.updateMany.mock.invocationCallOrder[0]).toBeLessThan(
      mockPrisma.joinRequest.updateMany.mock.invocationCallOrder[0],
    )
  })

  it('approve: the welcome text after the commit, under request-approved:<id>', async () => {
    await decideRequest('req_jamie', 'approve', NOW)
    expect(mockNotify).toHaveBeenCalledWith('seed_requester_jamie', 'request_approved', {
      key: 'request-approved:req_jamie',
      data: {},
    })
    expect(mockPrisma.$transaction.mock.invocationCallOrder[0]).toBeLessThan(mockNotify.mock.invocationCallOrder[0])
  })

  it('reads the answers in first-YES order, respondedAt then id, so the tie-break is the same rule as the card (#117)', async () => {
    await decideRequest('req_jamie', 'approve', NOW)
    expect(mockPrisma.joinRequest.findUnique).toHaveBeenCalledWith({
      where: { id: 'req_jamie' },
      select: expect.objectContaining({
        confirmations: {
          select: { id: true, memberId: true, answer: true, respondedAt: true },
          orderBy: [{ respondedAt: 'asc' }, { id: 'asc' }],
        },
      }),
    })
  })

  it('approve with no YES: invitedById null, still via REQUEST', async () => {
    mockPrisma.joinRequest.findUnique.mockResolvedValue(
      head({ confirmations: [{ id: 'conf_kara', memberId: 'persona_l1', answer: 'NO', respondedAt: NOW }] }) as never,
    )
    await decideRequest('req_jamie', 'approve', NOW)
    expect(mockPrisma.user.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ invitedById: null, joinedVia: 'REQUEST' }) }),
    )
  })

  it('approve when the requester is no longer PENDING: rolled back, nothing decided, nobody texted', async () => {
    mockPrisma.user.updateMany.mockResolvedValue({ count: 0 } as never)
    expect(await decideRequest('req_jamie', 'approve', NOW)).toEqual({
      ok: false,
      status: 409,
      error: 'requester_unavailable',
      message: expect.any(String),
    })
    expect(mockPrisma.joinRequest.updateMany).not.toHaveBeenCalled()
    expect(mockNotify).not.toHaveBeenCalled()
  })

  it('approve racing an invite that admitted them (and deleted the request, ADR 0090): 404, nothing changes', async () => {
    mockPrisma.user.updateMany.mockResolvedValue({ count: 0 } as never)
    mockPrisma.joinRequest.findUnique.mockResolvedValueOnce(head() as never).mockResolvedValueOnce(null as never)
    expect(await decideRequest('req_jamie', 'approve', NOW)).toMatchObject({ ok: false, status: 404, error: 'not_found' })
    expect(mockNotify).not.toHaveBeenCalled()
  })

  it('approve losing to a decline: the transaction throws, so the admit rolls back; 409 already_decided', async () => {
    mockPrisma.joinRequest.updateMany.mockResolvedValue({ count: 0 } as never)
    mockPrisma.joinRequest.findUnique
      .mockResolvedValueOnce(head() as never)
      .mockResolvedValueOnce(head({ status: 'DECLINED', decidedAt: NOW }) as never)
    let threw = false
    mockPrisma.$transaction.mockImplementation((async (fn: (tx: unknown) => unknown) => {
      try {
        return await fn(mockPrisma)
      } catch (e) {
        threw = true
        throw e
      }
    }) as never)
    expect(await decideRequest('req_jamie', 'approve', NOW)).toMatchObject({ status: 409, error: 'already_decided' })
    expect(threw).toBe(true)
    expect(mockNotify).not.toHaveBeenCalled()
  })

  it('decline: DECLINED from WITH_OWNER only, the neutral text under request-declined:<id>, nobody admitted', async () => {
    mockPrisma.joinRequest.findFirst.mockResolvedValue(jamieRow({ status: 'DECLINED', decidedAt: NOW }) as never)
    const result = await decideRequest('req_jamie', 'decline', NOW)
    expect(result).toMatchObject({ ok: true, request: { status: 'DECLINED' } })
    expect(mockPrisma.joinRequest.updateMany).toHaveBeenCalledWith({
      where: { id: 'req_jamie', status: { in: ['CONFIRMING', 'WITH_OWNER'] } },
      data: { status: 'DECLINED', decidedAt: NOW },
    })
    expect(mockPrisma.user.updateMany).not.toHaveBeenCalled()
    expect(mockNotify).toHaveBeenCalledWith('seed_requester_jamie', 'request_declined', {
      key: 'request-declined:req_jamie',
      data: {},
    })
  })

  it('decline of someone no longer PENDING: decided, but no "not taking new clients" text', async () => {
    mockPrisma.user.findUnique.mockResolvedValue({ status: 'ACTIVE' } as never)
    expect(await decideRequest('req_jamie', 'decline', NOW)).toMatchObject({ ok: true })
    expect(mockNotify).not.toHaveBeenCalled()
  })

  it('a failed text does not undo or fail the decision (the ledger keeps it)', async () => {
    mockNotify.mockRejectedValue(new Error('push down'))
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await decideRequest('req_jamie', 'approve', NOW)).toMatchObject({ ok: true })
    spy.mockRestore()
  })

  describe('early, while CONFIRMING (ADR 0119)', () => {
    // Nobody named could vouch: one member still to answer, one name matched nobody.
    const confirming = () =>
      head({
        status: 'CONFIRMING',
        confirmations: [
          { id: 'conf_kara', memberId: 'persona_l1', answer: null, respondedAt: null },
          { id: 'conf_nobody', memberId: null, answer: null, respondedAt: null },
        ],
      })

    beforeEach(() => {
      mockPrisma.joinRequest.findUnique.mockResolvedValue(confirming() as never)
    })

    it('decline: DECLINED with decidedAt by the same conditional update, and the neutral notice', async () => {
      mockPrisma.joinRequest.findFirst.mockResolvedValue(jamieRow({ status: 'DECLINED', decidedAt: NOW }) as never)
      expect(await decideRequest('req_jamie', 'decline', NOW)).toMatchObject({ ok: true, request: { status: 'DECLINED' } })
      expect(mockPrisma.joinRequest.updateMany).toHaveBeenCalledWith({
        where: { id: 'req_jamie', status: { in: ['CONFIRMING', 'WITH_OWNER'] } },
        data: { status: 'DECLINED', decidedAt: NOW },
      })
      expect(mockNotify).toHaveBeenCalledWith('seed_requester_jamie', 'request_declined', {
        key: 'request-declined:req_jamie',
        data: {},
      })
    })

    it('approve: admitted with no YES (invitedById null), APPROVED, and the welcome notice', async () => {
      expect(await decideRequest('req_jamie', 'approve', NOW)).toMatchObject({ ok: true })
      expect(mockPrisma.user.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ invitedById: null, joinedVia: 'REQUEST', depth: 2 }) }),
      )
      expect(mockPrisma.joinRequest.updateMany).toHaveBeenCalledWith({
        where: { id: 'req_jamie', status: { in: ['CONFIRMING', 'WITH_OWNER'] } },
        data: { status: 'APPROVED', decidedAt: NOW },
      })
      expect(mockNotify).toHaveBeenCalledWith('seed_requester_jamie', 'request_approved', {
        key: 'request-approved:req_jamie',
        data: {},
      })
    })

    it('a request withdrawn under her: 404, nothing written survives, nobody notified', async () => {
      mockPrisma.joinRequest.updateMany.mockResolvedValue({ count: 0 } as never)
      mockPrisma.joinRequest.findUnique.mockResolvedValueOnce(confirming() as never).mockResolvedValueOnce(null as never)
      for (const decision of ['approve', 'decline'] as const) {
        expect(await decideRequest('req_jamie', decision, NOW)).toMatchObject({ ok: false, status: 404, error: 'not_found' })
        mockPrisma.joinRequest.findUnique.mockResolvedValueOnce(confirming() as never).mockResolvedValueOnce(null as never)
      }
      expect(mockNotify).not.toHaveBeenCalled()
    })
  })

  it.each([
    ['missing', 404, 'not_found', null],
    ['FILTERED', 404, 'not_found', head({ status: 'FILTERED' })],
    ['declined at the deadline after being filtered', 404, 'not_found', head({ status: 'DECLINED', decidedAt: null })],
    ['APPROVED', 409, 'already_decided', head({ status: 'APPROVED', decidedAt: NOW })],
    ['DECLINED', 409, 'already_decided', head({ status: 'DECLINED', decidedAt: NOW })],
  ])('%s → %i %s, nothing written or sent', async (_label, status, error, row) => {
    mockPrisma.joinRequest.findUnique.mockResolvedValue(row as never)
    for (const decision of ['approve', 'decline'] as const) {
      expect(await decideRequest('req_x', decision, NOW)).toMatchObject({ ok: false, status, error })
    }
    expect(mockPrisma.user.updateMany).not.toHaveBeenCalled()
    expect(mockPrisma.joinRequest.updateMany).not.toHaveBeenCalled()
    expect(mockNotify).not.toHaveBeenCalled()
  })
})

// ---- S11.2: the cron's request deadlines (ADRs 0094, 0095, 0097, 0098) ----------------

type FindArgs = { where: Record<string, unknown> }

/** Answers each of the deadline job's queries by what it asks for. */
function deadlineRows(rows: {
  declined?: { id: string; requesterId: string }[]
  answered?: { id: string }[]
  lapsed?: { id: string }[]
  filtered?: { id: string; requesterId: string; requester: { status: string } }[]
  missingCards?: { id: string }[]
}) {
  mockPrisma.joinRequest.findMany.mockImplementation((async ({ where }: FindArgs) => {
    if (where.status === 'DECLINED') return rows.declined ?? []
    if (where.status === 'FILTERED') return rows.filtered ?? []
    if (where.status === 'WITH_OWNER') return rows.missingCards ?? []
    if (where.status === 'CONFIRMING' && 'confirmations' in where) return rows.answered ?? []
    if (where.status === 'CONFIRMING') return rows.lapsed ?? []
    throw new Error(`unexpected query ${JSON.stringify(where)}`)
  }) as never)
}

/** The query for `status`; `extra` picks the one with (or, prefixed `!`, without) that field. */
const queryFor = (status: string, extra?: string) =>
  (mockPrisma.joinRequest.findMany.mock.calls as unknown as [FindArgs][])
    .map(([args]) => args)
    .find(
      (a) =>
        a.where.status === status &&
        (extra === undefined || (extra.startsWith('!') ? !(extra.slice(1) in a.where) : extra in a.where)),
    )

describe('runRequestDeadlines', () => {
  const build = vi.fn()

  beforeEach(() => {
    mockPrisma.notice.findMany.mockResolvedValue([] as never)
    mockPrisma.joinRequest.updateMany.mockResolvedValue({ count: 1 } as never)
    build.mockResolvedValue('built')
  })

  it('CONFIRMING past its deadline: → WITH_OWNER by a conditional update on status and deadline', async () => {
    deadlineRows({ lapsed: [{ id: 'req_priya' }] })
    await runRequestDeadlines(NOW, build)

    expect(queryFor('CONFIRMING', '!confirmations')!.where).toEqual({ status: 'CONFIRMING', deadlineAt: { lte: NOW } })
    expect(mockPrisma.joinRequest.updateMany).toHaveBeenCalledWith({
      where: { id: 'req_priya', status: 'CONFIRMING', deadlineAt: { lte: NOW } },
      data: { status: 'WITH_OWNER' },
    })
  })

  it('the card is built by the ADR 0095 sweep, so a moved request and an old failed build are finished alike', async () => {
    deadlineRows({ missingCards: [{ id: 'req_priya' }, { id: 'req_old' }] })
    build.mockResolvedValueOnce('built').mockResolvedValueOnce('notify_failed')

    expect(await runRequestDeadlines(NOW, build)).toEqual({ sent: 1, skipped: 0, failed: 1 })
    expect(queryFor('WITH_OWNER')!.where).toEqual({ status: 'WITH_OWNER', ownerNotifiedAt: null })
    expect(build.mock.calls).toEqual([
      ['req_priya', NOW],
      ['req_old', NOW],
    ])
  })

  it('the sweep runs after the moves, so a request moved this tick gets its card this tick', async () => {
    deadlineRows({ lapsed: [{ id: 'req_priya' }], missingCards: [{ id: 'req_priya' }] })
    await runRequestDeadlines(NOW, build)
    expect(mockPrisma.joinRequest.updateMany.mock.invocationCallOrder[0]).toBeLessThan(build.mock.invocationCallOrder[0])
  })

  it('a move another tick won is counted skipped, and a card another builder won too', async () => {
    deadlineRows({ lapsed: [{ id: 'req_priya' }], missingCards: [{ id: 'req_priya' }] })
    mockPrisma.joinRequest.updateMany.mockResolvedValue({ count: 0 } as never)
    build.mockResolvedValue('skipped')
    expect(await runRequestDeadlines(NOW, build)).toEqual({ sent: 0, skipped: 2, failed: 0 })
  })

  it('every matched member answered but the hand-over never ran: handed over before the deadline', async () => {
    deadlineRows({ answered: [{ id: 'req_lost' }] })
    mockPrisma.joinConfirmation.findMany.mockResolvedValue([{ answer: 'YES' }, { answer: 'NO' }] as never)
    await runRequestDeadlines(NOW, build)

    expect(queryFor('CONFIRMING', 'confirmations')!.where).toEqual({
      status: 'CONFIRMING',
      deadlineAt: { gt: NOW },
      createdAt: { lte: NOW },
      confirmations: {
        some: { memberId: { not: null } },
        none: { memberId: { not: null }, answer: null },
      },
    })
    expect(mockPrisma.joinRequest.updateMany).toHaveBeenCalledWith({
      where: { id: 'req_lost', status: 'CONFIRMING' },
      data: { status: 'WITH_OWNER' },
    })
  })

  it('FILTERED past its deadline: DECLINED with decidedAt left null (ADR 0097), and the neutral text', async () => {
    deadlineRows({ filtered: [{ id: 'req_f', requesterId: 'u_f', requester: { status: 'PENDING' } }] })
    expect(await runRequestDeadlines(NOW, build)).toEqual({ sent: 1, skipped: 0, failed: 0 })

    expect(queryFor('FILTERED')!.where).toEqual({ status: 'FILTERED', deadlineAt: { lte: NOW } })
    const update = mockPrisma.joinRequest.updateMany.mock.calls[0][0] as { where: unknown; data: Record<string, unknown> }
    expect(update).toEqual({
      where: { id: 'req_f', status: 'FILTERED', deadlineAt: { lte: NOW } },
      data: { status: 'DECLINED' },
    })
    expect(update.data).not.toHaveProperty('decidedAt')
    // The cron's decline is its job's to resend, never the tick sweep's (ADR 0117).
    expect(mockNotify).toHaveBeenCalledWith('u_f', 'request_declined', { key: 'request-declined:req_f', data: {}, tickRetry: false })
  })

  it('FILTERED declined by another tick first: no second text', async () => {
    deadlineRows({ filtered: [{ id: 'req_f', requesterId: 'u_f', requester: { status: 'PENDING' } }] })
    mockPrisma.joinRequest.updateMany.mockResolvedValue({ count: 0 } as never)
    expect(await runRequestDeadlines(NOW, build)).toEqual({ sent: 0, skipped: 1, failed: 0 })
    expect(mockNotify).not.toHaveBeenCalled()
  })

  it('a FILTERED requester who is no longer PENDING is declined but not texted (ADR 0097)', async () => {
    deadlineRows({ filtered: [{ id: 'req_f', requesterId: 'u_f', requester: { status: 'REMOVED' } }] })
    expect(await runRequestDeadlines(NOW, build)).toEqual({ sent: 0, skipped: 1, failed: 0 })
    expect(mockPrisma.joinRequest.updateMany).toHaveBeenCalled()
    expect(mockNotify).not.toHaveBeenCalled()
  })

  it('a decline text that failed (or never went: the tick died) is retried while owed; a sent one is skipped', async () => {
    deadlineRows({
      declined: [
        { id: 'req_a', requesterId: 'u_a' },
        { id: 'req_b', requesterId: 'u_b' },
      ],
    })
    mockPrisma.notice.findMany.mockResolvedValue([{ key: 'request-declined:req_b', status: 'sent', attempts: 1 }] as never)

    expect(await runRequestDeadlines(NOW, build)).toEqual({ sent: 1, skipped: 1, failed: 0 })
    expect(queryFor('DECLINED')!.where).toEqual({
      status: 'DECLINED',
      // Only the cron's declines: Yoyo's own (decidedAt set) are inline sends.
      decidedAt: null,
      deadlineAt: { gt: new Date(NOW.getTime() - 7 * 24 * HOUR), lte: NOW },
      requester: { status: 'PENDING' },
    })
    expect(mockNotify).toHaveBeenCalledTimes(1)
    expect(mockNotify).toHaveBeenCalledWith('u_a', 'request_declined', { key: 'request-declined:req_a', data: {}, tickRetry: false })
  })

  it('a send that throws is counted failed and the rest still run', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    deadlineRows({
      filtered: [
        { id: 'req_f1', requesterId: 'u_1', requester: { status: 'PENDING' } },
        { id: 'req_f2', requesterId: 'u_2', requester: { status: 'PENDING' } },
      ],
    })
    mockNotify.mockRejectedValueOnce(new Error('push down'))
    expect(await runRequestDeadlines(NOW, build)).toEqual({ sent: 1, skipped: 0, failed: 1 })
    expect(error).toHaveBeenCalled()
    error.mockRestore()
  })

  it('a card whose owner notice another tick already sent is counted skipped, not sent', async () => {
    deadlineRows({ missingCards: [{ id: 'req_priya' }] })
    build.mockResolvedValue('notify_skipped')
    expect(await runRequestDeadlines(NOW, build)).toEqual({ sent: 0, skipped: 1, failed: 0 })
  })

  it('uses requestCard.buildRequestCard by default', async () => {
    deadlineRows({ missingCards: [{ id: 'req_priya' }] })
    vi.mocked(buildRequestCard).mockResolvedValue('built')
    await runRequestDeadlines(NOW)
    expect(buildRequestCard).toHaveBeenCalledWith('req_priya', NOW)
  })
})

describe('resendMemberAsks (an ask lost with its after() is sent by the cron)', () => {
  const open = [
    { id: 'jc_lost', memberId: 'persona_l1', request: { nameGiven: 'Priya Shah' } },
    { id: 'jc_sent', memberId: 'persona_l2', request: { nameGiven: 'Priya Shah' } },
  ]

  beforeEach(() => {
    mockPrisma.joinConfirmation.findMany.mockResolvedValue(open as never)
    mockPrisma.notice.findMany.mockResolvedValue([{ key: 'vouch-ask:jc_sent', status: 'sent', attempts: 1 }] as never)
  })

  it('asks only open confirmations of ACTIVE members on live requests', async () => {
    await resendMemberAsks(NOW)
    expect(mockPrisma.joinConfirmation.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          answer: null,
          memberId: { not: null },
          createdAt: { lte: NOW },
          member: { status: 'ACTIVE' },
          request: { is: { status: 'CONFIRMING', deadlineAt: { gt: NOW } } },
        },
      }),
    )
  })

  it('sends the asks still owed under the same vouch-ask key, and skips the rest', async () => {
    expect(await resendMemberAsks(NOW)).toEqual({ sent: 1, skipped: 1, failed: 0 })
    expect(mockNotify).toHaveBeenCalledTimes(1)
    expect(mockNotify).toHaveBeenCalledWith('persona_l1', 'member_confirmation_ask', {
      key: 'vouch-ask:jc_lost',
      data: { confirmationId: 'jc_lost', requesterName: 'Priya Shah' },
    })
  })

  it('a failed or throwing send is counted failed', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    mockPrisma.notice.findMany.mockResolvedValue([] as never)
    mockNotify
      .mockResolvedValueOnce({ status: 'failed', channels: ['push'], delivered: [], error: 'x' })
      .mockRejectedValueOnce(new Error('boom'))
    expect(await resendMemberAsks(NOW)).toEqual({ sent: 0, skipped: 0, failed: 2 })
    error.mockRestore()
  })

  it('100+ open asks already sent do not starve a newer one still owed: it pages past them', async () => {
    const sent = Array.from({ length: 100 }, (_, i) => ({
      id: `jc_sent_${i}`,
      memberId: 'persona_l2',
      request: { nameGiven: 'Old Request' },
    }))
    mockPrisma.joinConfirmation.findMany
      .mockReset()
      .mockResolvedValueOnce(sent as never)
      .mockResolvedValueOnce([{ id: 'jc_new', memberId: 'persona_l1', request: { nameGiven: 'Priya Shah' } }] as never)
    mockPrisma.notice.findMany.mockImplementation((async ({ where }: { where: { key: { in: string[] } } }) =>
      where.key.in
        .filter((k) => k.startsWith('vouch-ask:jc_sent_'))
        .map((key) => ({ key, status: 'sent', attempts: 1 }))) as never)

    expect(await resendMemberAsks(NOW)).toEqual({ sent: 1, skipped: 100, failed: 0 })
    expect(mockNotify).toHaveBeenCalledTimes(1)
    expect(mockNotify).toHaveBeenCalledWith('persona_l1', 'member_confirmation_ask', expect.objectContaining({ key: 'vouch-ask:jc_new' }))
    // The second page starts after the last row of the first, in a stable order.
    const calls = mockPrisma.joinConfirmation.findMany.mock.calls as unknown as [Record<string, unknown>][]
    expect(calls[0][0]).toMatchObject({ orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 100 })
    expect(calls[1][0]).toMatchObject({ cursor: { id: 'jc_sent_99' }, skip: 1, take: 100 })
  })
})

// ---- The requester withdraws (ADR 0119) ------------------------------------------------

describe('withdrawJoinRequest', () => {
  const ninaRow = (status: string | null, joinRequestCount = 1, over: Record<string, unknown> = {}) => ({
    status: 'PENDING',
    termsVersion: 1,
    joinRequestCount,
    joinRequest: status ? { status } : null,
    ...over,
  })

  beforeEach(() => {
    mockPrisma.user.findUnique.mockResolvedValue(ninaRow('CONFIRMING') as never)
    mockPrisma.joinRequest.deleteMany.mockResolvedValue({ count: 1 } as never)
    mockPrisma.user.updateMany.mockResolvedValue({ count: 0 } as never)
  })

  it('deletes the pending request (its confirmations cascade) under the user lock: back to needs_door', async () => {
    expect(await withdrawJoinRequest(nina.id)).toEqual({ ok: true, stage: 'needs_door' })
    expect(lockLiveUserForWrite).toHaveBeenCalledWith(prisma, nina.id)
    expect(mockPrisma.joinRequest.deleteMany).toHaveBeenCalledWith({
      where: { requesterId: nina.id, status: { in: ['CONFIRMING', 'WITH_OWNER', 'FILTERED'] } },
    })
    expect(vi.mocked(lockLiveUserForWrite).mock.invocationCallOrder[0]).toBeLessThan(
      mockPrisma.joinRequest.deleteMany.mock.invocationCallOrder[0],
    )
  })

  it('CONFIRMING, WITH_OWNER and FILTERED: the same answer and the same calls, so a filtered request is not told apart (ADR 0037)', async () => {
    const calls: unknown[] = []
    for (const status of ['CONFIRMING', 'WITH_OWNER', 'FILTERED']) {
      vi.clearAllMocks()
      mockPrisma.user.findUnique.mockResolvedValue(ninaRow(status) as never)
      const result = await withdrawJoinRequest(nina.id)
      calls.push({
        result,
        deleted: mockPrisma.joinRequest.deleteMany.mock.calls,
        bumped: mockPrisma.user.updateMany.mock.calls,
      })
    }
    expect(calls[1]).toEqual(calls[0])
    expect(calls[2]).toEqual(calls[0])
  })

  it('a request sent before the count existed counts as one, so the cap still holds', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(ninaRow('CONFIRMING', 0) as never)
    await withdrawJoinRequest(nina.id)
    expect(mockPrisma.user.updateMany).toHaveBeenCalledWith({
      where: { id: nina.id, joinRequestCount: 0 },
      data: { joinRequestCount: 1 },
    })
  })

  it('after the last request allowed: 409 request_limit, nothing deleted, whatever the status', async () => {
    for (const status of ['CONFIRMING', 'WITH_OWNER', 'FILTERED']) {
      mockPrisma.user.findUnique.mockResolvedValue(ninaRow(status, 3) as never)
      expect(await withdrawJoinRequest(nina.id)).toEqual({
        ok: false,
        status: 409,
        error: 'request_limit',
        message: expect.any(String),
      })
    }
    expect(mockPrisma.joinRequest.deleteMany).not.toHaveBeenCalled()
  })

  it('a declined request is final: 409 not_pending with the stage, nothing deleted', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(ninaRow('DECLINED') as never)
    expect(await withdrawJoinRequest(nina.id)).toEqual({
      ok: false,
      status: 409,
      error: 'not_pending',
      stage: 'request_declined',
      message: expect.any(String),
    })
    expect(mockPrisma.joinRequest.deleteMany).not.toHaveBeenCalled()
  })

  it.each([
    ['active', ninaRow(null, 1, { status: 'ACTIVE' })],
    ['needs_terms', ninaRow('CONFIRMING', 1, { termsVersion: null })],
  ])('%s: 409 not_pending, nothing deleted', async (stage, row) => {
    mockPrisma.user.findUnique.mockResolvedValue(row as never)
    expect(await withdrawJoinRequest(nina.id)).toMatchObject({ ok: false, status: 409, error: 'not_pending', stage })
    expect(mockPrisma.joinRequest.deleteMany).not.toHaveBeenCalled()
  })

  it('nothing to withdraw (a double tap): the same success, nothing deleted', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(ninaRow(null) as never)
    expect(await withdrawJoinRequest(nina.id)).toEqual({ ok: true, stage: 'needs_door' })
    expect(mockPrisma.joinRequest.deleteMany).not.toHaveBeenCalled()
  })

  it('Yoyo declined it just before: the delete finds nothing, and the answer says declined', async () => {
    mockPrisma.joinRequest.deleteMany.mockResolvedValue({ count: 0 } as never)
    mockPrisma.joinRequest.findUnique.mockResolvedValue({ status: 'DECLINED' } as never)
    expect(await withdrawJoinRequest(nina.id)).toMatchObject({ ok: false, status: 409, error: 'not_pending', stage: 'request_declined' })
    expect(mockPrisma.user.updateMany).not.toHaveBeenCalled()
  })

  it('an account deleted meanwhile: signed_out, nothing read or deleted', async () => {
    vi.mocked(lockLiveUserForWrite).mockResolvedValue(false)
    expect(await withdrawJoinRequest(nina.id)).toEqual({ ok: false, status: 401, error: 'signed_out' })
    expect(mockPrisma.joinRequest.deleteMany).not.toHaveBeenCalled()
  })
})
