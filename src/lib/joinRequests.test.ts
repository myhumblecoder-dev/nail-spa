import { describe, it, expect, vi, beforeEach } from 'vitest'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db'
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
  type JoinRequestBody,
} from './joinRequests'
import { CONFIRMATION_SELECT } from './dto'
import { buildRequestCard } from './requestCard'

vi.mock('@/lib/db', () => ({
  prisma: {
    settings: { upsert: vi.fn() },
    joinRequest: { findUnique: vi.fn(), create: vi.fn(), updateMany: vi.fn() },
    joinConfirmation: { findMany: vi.fn(), findFirst: vi.fn(), updateMany: vi.fn() },
    user: { findMany: vi.fn() },
    account: { findMany: vi.fn() },
    blockedIdentity: { findMany: vi.fn() },
    rateLimit: { upsert: vi.fn() },
  },
}))
vi.mock('@/lib/notify', () => ({ notify: vi.fn() }))
vi.mock('./requestCard', () => ({ buildRequestCard: vi.fn() }))

const mockPrisma = vi.mocked(prisma, true)
const mockNotify = vi.mocked(notify)

const NOW = new Date('2026-12-01T15:00:00Z')
const HOUR = 60 * 60 * 1000
const IP = '203.0.113.7'

// Nina at needs_door: PENDING, verified phone, current terms, no request.
const nina = {
  id: 'persona_newcomer',
  status: 'PENDING' as const,
  phone: '+15555550104',
  email: 'nina@example.com',
  phoneVerifiedAt: new Date('2026-11-30T12:00:00Z'),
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
  mockNotify.mockResolvedValue({ status: 'sent', channels: ['sms'] })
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

  it('a blocked phone is FILTERED', async () => {
    mockPrisma.blockedIdentity.findMany.mockResolvedValue([
      { kind: 'phone', valueHmac: identityHmac('phone', nina.phone) },
    ] as never)
    await expectFiltered()
  })

  it('a blocked sign-in account is FILTERED', async () => {
    mockPrisma.account.findMany.mockResolvedValue([
      { provider: 'google', providerAccountId: 'g-sub-1', email: 'other@example.com' },
    ] as never)
    mockPrisma.blockedIdentity.findMany.mockResolvedValue([
      { kind: 'google', valueHmac: identityHmac('google', 'g-sub-1') },
    ] as never)
    await expectFiltered()
    const where = mockPrisma.blockedIdentity.findMany.mock.calls[0][0] as unknown as {
      where: { OR: { kind: string }[] }
    }
    expect(where.where.OR.map((c) => c.kind).sort()).toEqual(['email', 'email', 'google', 'phone'])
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

describe('submitJoinRequest: only from needs_door', () => {
  it.each([
    ['needs_phone', { ...nina, phoneVerifiedAt: null }],
    ['needs_terms', { ...nina, termsVersion: null }],
    ['active', { ...nina, status: 'ACTIVE' as const }],
  ])('%s → that stage back, nothing written', async (stage, user) => {
    expect(await submitJoinRequest(user, body(), NOW, IP)).toEqual({ stage, asks: [] })
    expect(mockPrisma.joinRequest.create).not.toHaveBeenCalled()
    expect(mockPrisma.rateLimit.upsert).not.toHaveBeenCalled()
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
