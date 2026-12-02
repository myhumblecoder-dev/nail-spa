import { describe, it, expect, vi, beforeEach } from 'vitest'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db'
import { notify } from '@/lib/notify'
import { identityHmac } from '@/lib/blocklist'
import { JOIN_REQUEST_LIMIT } from '@/lib/rateLimit'
import { parseJoinRequest, submitJoinRequest, sendMemberAsks, type JoinRequestBody } from './joinRequests'

vi.mock('@/lib/db', () => ({
  prisma: {
    settings: { upsert: vi.fn() },
    joinRequest: { findUnique: vi.fn(), create: vi.fn() },
    user: { findMany: vi.fn() },
    account: { findMany: vi.fn() },
    blockedIdentity: { findMany: vi.fn() },
    rateLimit: { upsert: vi.fn() },
  },
}))
vi.mock('@/lib/notify', () => ({ notify: vi.fn() }))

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
