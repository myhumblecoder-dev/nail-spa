import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { prisma } from '@/lib/db'
import { getProviders } from '@/lib/providers'
import { notifyOwner } from '@/lib/notify'
import {
  REQUEST_SELECT,
  buildMissingCards,
  buildRequestCard,
  computeFacts,
  factLines,
  templateSummary,
  type CardFacts,
  type CardInput,
  type StoredFacts,
} from './requestCard'

vi.mock('@/lib/db', () => ({
  prisma: {
    settings: { upsert: vi.fn() },
    aiUsage: { findMany: vi.fn(), create: vi.fn() },
    joinRequest: { findUnique: vi.fn(), findMany: vi.fn(), updateMany: vi.fn() },
    user: { findMany: vi.fn() },
    blockedIdentity: { findMany: vi.fn() },
  },
}))
vi.mock('@/lib/providers', () => ({ getProviders: vi.fn() }))
vi.mock('@/lib/notify', () => ({ notifyOwner: vi.fn() }))

const db = vi.mocked(prisma, true)
const complete = vi.fn()

const NOW = new Date('2026-12-02T15:00:00Z')
const DEADLINE = new Date('2026-12-04T15:00:00Z')
const kara = { id: 'persona_l1', name: 'Kara Lee' }
const mia = { id: 'persona_l2', name: 'Mia Chen' }

const input = (over: Partial<CardInput> = {}): CardInput => ({
  nameGiven: 'Priya Shah',
  deadlineAt: DEADLINE,
  confirmations: [
    { id: 'c1', namedAs: 'Kara Lee', member: kara, answer: 'YES', note: 'Gym friend, lovely.', respondedAt: NOW },
    { id: 'c2', namedAs: 'Jen S.', member: null, answer: null, note: null, respondedAt: null },
  ],
  removedNames: [],
  blockedNames: [],
  ...over,
})

describe('computeFacts', () => {
  it('Facts first: Kara said YES with a note, "Jen S." matched nobody', () => {
    const facts = computeFacts(input(), NOW)
    expect(facts).toEqual<CardFacts>({
      version: 1,
      requesterName: 'Priya Shah',
      people: [
        { namedAs: 'Kara Lee', member: kara, outcome: 'yes', note: 'Gym friend, lovely.' },
        { namedAs: 'Jen S.', member: null, outcome: 'no_member', note: null },
      ],
      confirmedCount: 1,
      namedCount: 2,
      confirmedBy: kara,
      warnings: ['unmatched_name'],
      similarNames: [],
    })
  })

  it('confirmedBy is the earliest YES, not the first named (ADR 0070)', () => {
    const facts = computeFacts(
      input({
        confirmations: [
          { id: 'c1', namedAs: 'Kara Lee', member: kara, answer: 'YES', note: null, respondedAt: new Date('2026-12-02T14:00:00Z') },
          { id: 'c2', namedAs: 'Mia Chen', member: mia, answer: 'YES', note: null, respondedAt: new Date('2026-12-02T09:00:00Z') },
        ],
      }),
      NOW,
    )
    expect(facts.confirmedBy).toEqual(mia)
    expect(facts.confirmedCount).toBe(2)
    expect(facts.warnings).toEqual([])
  })

  it('two YES answers in the same instant: confirmedBy is the lower confirmation id, whatever order the rows are in (#117)', () => {
    const [a, b] = [
      { id: 'conf_a', namedAs: 'Mia Chen', member: mia, answer: 'YES' as const, note: null, respondedAt: NOW },
      { id: 'conf_b', namedAs: 'Kara Lee', member: kara, answer: 'YES' as const, note: null, respondedAt: NOW },
    ]
    expect(computeFacts(input({ confirmations: [a, b] }), NOW).confirmedBy).toEqual(mia)
    expect(computeFacts(input({ confirmations: [b, a] }), NOW).confirmedBy).toEqual(mia)
  })

  it('a NO, and silence past the deadline, are facts and warnings', () => {
    const facts = computeFacts(
      input({
        deadlineAt: NOW,
        confirmations: [
          { id: 'c1', namedAs: 'Kara Lee', member: kara, answer: 'NO', note: 'Never met her.', respondedAt: NOW },
          { id: 'c2', namedAs: 'Mia', member: mia, answer: null, note: null, respondedAt: null },
        ],
      }),
      NOW,
    )
    expect(facts.people.map((p) => p.outcome)).toEqual(['no', 'no_answer'])
    expect(facts.confirmedBy).toBeNull()
    expect(facts.confirmedCount).toBe(0)
    expect(facts.warnings).toEqual(['said_no', 'no_answer'])
  })

  it('a member with no stored name is shown as she was named', () => {
    const facts = computeFacts(
      input({ confirmations: [{ id: 'c1', namedAs: 'Kara', member: { id: 'u1', name: null }, answer: 'YES', note: null, respondedAt: NOW }] }),
      NOW,
    )
    expect(facts.people[0].member).toEqual({ id: 'u1', name: 'Kara' })
  })

  it('similar names among removed and blocked people: within 2 edits, either word order, once each', () => {
    const facts = computeFacts(
      input({
        removedNames: ['Priya Shaw', 'Rae', null],
        blockedNames: ['Pria Shah', 'Pria Shah', 'shah, priya', 'Priyanka Sharma', null, ''],
      }),
      NOW,
    )
    expect(facts.similarNames).toEqual(['Priya Shaw', 'Pria Shah', 'shah, priya'])
  })
})

describe('factLines and templateSummary', () => {
  const facts = computeFacts(input({ removedNames: ['Priya Shaw'] }), NOW)

  it('one line per fact, as the card states them', () => {
    expect(factLines(facts)).toEqual([
      'Requester: Priya Shah',
      'Kara Lee: YES "Gym friend, lovely."',
      '"Jen S.": no member found',
      '1 of 2 named people confirmed',
      'Name similar to a removed or blocked person: "Priya Shaw"',
    ])
  })

  it('silence and NO read plainly', () => {
    const f = computeFacts(
      input({
        deadlineAt: NOW,
        confirmations: [
          { id: 'c1', namedAs: 'Kara L.', member: kara, answer: 'NO', note: null, respondedAt: NOW },
          { id: 'c2', namedAs: 'Mia', member: mia, answer: null, note: null, respondedAt: null },
        ],
      }),
      NOW,
    )
    expect(factLines(f)).toEqual([
      'Requester: Priya Shah',
      'Kara Lee (named as "Kara L."): NO',
      'Mia Chen (named as "Mia"): no answer before the deadline',
      '0 of 2 named people confirmed',
    ])
  })

  it('the template renders the same facts in a sentence or two', () => {
    expect(templateSummary(facts)).toBe(
      '1 of 2 named people confirmed. Kara Lee said yes ("Gym friend, lovely."). No member found for "Jen S.". ' +
        'The name is similar to a removed or blocked person: "Priya Shaw".',
    )
  })
})

// ---- buildRequestCard ---------------------------------------------------------

const requester = { name: 'Priya Shah', phone: '+15555550103', email: 'priya@example.com' }
const row = (over: Record<string, unknown> = {}) => ({
  id: 'req_priya',
  status: 'WITH_OWNER',
  nameGiven: 'Priya Shah',
  deadlineAt: DEADLINE,
  ownerNotifiedAt: null,
  facts: null,
  summary: null,
  // Never selected; here so a leak would show in the prompt.
  requester,
  confirmations: [
    {
      namedAs: 'Kara Lee',
      answer: 'YES',
      note: 'Gym friend, lovely.',
      respondedAt: NOW,
      member: { ...kara, phone: '+15555550101', email: 'kara@example.com' },
    },
    { namedAs: 'Jen S.', answer: null, note: null, respondedAt: null, member: null },
  ],
  ...over,
})

const ADDRESS = '12 Elm Street, Springfield'
const OWNER_NOTE = 'Allergic to acetone'

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv('AI_MONTHLY_CEILING_USD', '5')
  vi.stubEnv('LLM_MODEL', '')
  db.settings.upsert.mockResolvedValue({ timezone: 'America/New_York', address: ADDRESS, addressNote: OWNER_NOTE } as never)
  db.aiUsage.findMany.mockResolvedValue([] as never)
  db.aiUsage.create.mockResolvedValue({} as never)
  db.joinRequest.findUnique.mockResolvedValue(row() as never)
  db.joinRequest.updateMany.mockResolvedValue({ count: 1 } as never)
  db.user.findMany.mockResolvedValue([{ name: 'Rae' }] as never)
  db.blockedIdentity.findMany.mockResolvedValue([{ name: 'Rae' }] as never)
  complete.mockResolvedValue({
    text: JSON.stringify({ summary: 'One of two named clients confirmed.' }),
    model: 'claude-haiku-5-5',
    inputTokens: 200,
    outputTokens: 20,
  })
  vi.mocked(getProviders).mockReturnValue({ llm: { complete } } as never)
  vi.mocked(notifyOwner).mockResolvedValue({ status: 'sent', channels: ['push'] })
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('buildRequestCard', () => {
  it('reads the request after the hand-over, selecting names and answers only', async () => {
    await buildRequestCard('req_priya', NOW)
    expect(db.joinRequest.findUnique).toHaveBeenCalledWith({ where: { id: 'req_priya' }, select: REQUEST_SELECT })
    const selected = JSON.stringify(REQUEST_SELECT)
    for (const field of ['phone', 'email', 'requester', 'notes']) expect(selected).not.toContain(`"${field}"`)
  })

  it('looks for similar names among REMOVED users and blocked identities only', async () => {
    await buildRequestCard('req_priya', NOW)
    expect(db.user.findMany).toHaveBeenCalledWith({ where: { status: 'REMOVED' }, select: { name: true } })
    expect(db.blockedIdentity.findMany).toHaveBeenCalledWith({ where: { name: { not: null } }, select: { name: true } })
  })

  it('stores facts and the model’s summary once, then pushes the owner "New request" with its route key', async () => {
    expect(await buildRequestCard('req_priya', NOW)).toBe('built')

    const facts = computeFacts(
      {
        ...input(),
        removedNames: ['Rae'],
        blockedNames: ['Rae'],
      },
      NOW,
    )
    expect(db.joinRequest.updateMany).toHaveBeenNthCalledWith(1, {
      where: { id: 'req_priya', status: 'WITH_OWNER', summary: null },
      // Which path wrote the summary is stored with it, in the same update (ADR 0095).
      data: { facts: { ...facts, summarySource: 'ai' }, summary: 'One of two named clients confirmed.' },
    })
    expect(notifyOwner).toHaveBeenCalledWith('owner_request_card', {
      key: 'request-card:req_priya',
      data: { requestId: 'req_priya', requesterName: 'Priya Shah', confirmed: 1, asked: 2 },
    })
    expect(db.joinRequest.updateMany).toHaveBeenNthCalledWith(2, {
      where: { id: 'req_priya', ownerNotifiedAt: null },
      data: { ownerNotifiedAt: NOW },
    })
  })

  it('the model sees names, answers and member notes, never phones, emails, the address or owner notes (ADR 0010)', async () => {
    await buildRequestCard('req_priya', NOW)
    expect(complete).toHaveBeenCalledTimes(1)
    const sent = JSON.stringify(complete.mock.calls[0][1])
    expect(sent).toContain('Kara Lee')
    expect(sent).toContain('Gym friend, lovely.')
    for (const secret of ['+1555555010', '555-01', 'priya@example.com', 'kara@example.com', ADDRESS, OWNER_NOTE, '@']) {
      expect(sent).not.toContain(secret)
    }
  })

  it('Ceiling spent: the template summary, and no model call', async () => {
    vi.stubEnv('AI_MONTHLY_CEILING_USD', '0')
    await buildRequestCard('req_priya', NOW)
    expect(complete).not.toHaveBeenCalled()
    expect(db.aiUsage.create).not.toHaveBeenCalled()
    const stored = db.joinRequest.updateMany.mock.calls[0][0].data as { facts: StoredFacts; summary: string }
    expect(stored.summary).toBe(templateSummary(stored.facts))
    expect(stored.facts.summarySource).toBe('template')
  })

  it('off-schema model output: the template is stored', async () => {
    complete.mockResolvedValue({ text: 'Approve her!', model: 'claude-haiku-5-5', inputTokens: 1, outputTokens: 1 })
    await buildRequestCard('req_priya', NOW)
    const stored = db.joinRequest.updateMany.mock.calls[0][0].data as { facts: StoredFacts; summary: string }
    expect(stored.summary).toBe(templateSummary(stored.facts))
    expect(stored.facts.summarySource).toBe('template')
  })

  it.each([
    ['still confirming', { status: 'CONFIRMING' }],
    ['decided', { status: 'APPROVED' }],
    ['filtered: never reaches Yoyo', { status: 'FILTERED' }],
    ['already notified', { ownerNotifiedAt: NOW }],
  ])('%s: nothing is built or sent', async (_name, over) => {
    db.joinRequest.findUnique.mockResolvedValue(row(over) as never)
    expect(await buildRequestCard('req_priya', NOW)).toBe('skipped')
    expect(complete).not.toHaveBeenCalled()
    expect(db.joinRequest.updateMany).not.toHaveBeenCalled()
    expect(notifyOwner).not.toHaveBeenCalled()
  })

  it('missing request: skipped', async () => {
    db.joinRequest.findUnique.mockResolvedValue(null as never)
    expect(await buildRequestCard('gone', NOW)).toBe('skipped')
  })

  it('another builder stored the card first: no second notice from this one', async () => {
    db.joinRequest.updateMany.mockResolvedValueOnce({ count: 0 } as never)
    expect(await buildRequestCard('req_priya', NOW)).toBe('skipped')
    expect(notifyOwner).not.toHaveBeenCalled()
  })

  it('card stored but the owner was never notified: notify from the stored facts, no new model call', async () => {
    const stored = { ...computeFacts(input(), NOW), summarySource: 'ai' }
    db.joinRequest.findUnique.mockResolvedValue(row({ facts: stored, summary: 'Stored.' }) as never)
    expect(await buildRequestCard('req_priya', NOW)).toBe('built')
    expect(complete).not.toHaveBeenCalled()
    expect(notifyOwner).toHaveBeenCalledWith('owner_request_card', {
      key: 'request-card:req_priya',
      data: { requestId: 'req_priya', requesterName: 'Priya Shah', confirmed: 1, asked: 2 },
    })
    expect(db.joinRequest.updateMany).toHaveBeenCalledTimes(1)
    expect(db.joinRequest.updateMany).toHaveBeenCalledWith({
      where: { id: 'req_priya', ownerNotifiedAt: null },
      data: { ownerNotifiedAt: NOW },
    })
  })

  it('a failed notice leaves ownerNotifiedAt null, so the sweep retries what is still owed', async () => {
    vi.mocked(notifyOwner).mockResolvedValue({ status: 'failed', channels: ['push'], delivered: [], error: 'push: 500' })
    expect(await buildRequestCard('req_priya', NOW)).toBe('notify_failed')
    expect(db.joinRequest.updateMany).toHaveBeenCalledTimes(1)
  })

  it('a skipped notice (no device, no phone) still counts as handed over: the card is in her queue', async () => {
    vi.mocked(notifyOwner).mockResolvedValue({ status: 'skipped', reason: 'no_channel' })
    expect(await buildRequestCard('req_priya', NOW)).toBe('notify_skipped')
    expect(db.joinRequest.updateMany).toHaveBeenCalledTimes(2)
  })

  it('a notice another builder already claimed: ownerNotifiedAt set, but reported notify_skipped, not built', async () => {
    // Two ticks: A stored the card and claimed request-card:<id>; B reads A's card and
    // its notify is a duplicate. Only A sent anything, so only A may count it.
    vi.mocked(notifyOwner).mockResolvedValue({ status: 'skipped', reason: 'duplicate' })
    expect(await buildRequestCard('req_priya', NOW)).toBe('notify_skipped')
    expect(db.joinRequest.updateMany).toHaveBeenLastCalledWith({
      where: { id: 'req_priya', ownerNotifiedAt: null },
      data: { ownerNotifiedAt: NOW },
    })
  })
})

describe('buildMissingCards (for the cron, S11.2)', () => {
  it('finds WITH_OWNER requests whose owner was never notified, oldest first', async () => {
    db.joinRequest.findMany.mockResolvedValue([] as never)
    await buildMissingCards(NOW, vi.fn())
    expect(db.joinRequest.findMany).toHaveBeenCalledWith({
      where: { status: 'WITH_OWNER', ownerNotifiedAt: null },
      select: { id: true },
      orderBy: { createdAt: 'asc' },
      take: 20,
    })
  })

  it('a card build that throws is logged and the rest are still built', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    db.joinRequest.findMany.mockResolvedValue([{ id: 'a' }, { id: 'b' }, { id: 'c' }] as never)
    const build = vi
      .fn()
      .mockRejectedValueOnce(new Error('model timed out'))
      .mockResolvedValueOnce('built')
      .mockResolvedValueOnce('notify_failed')

    expect(await buildMissingCards(NOW, build)).toEqual({ built: 1, failed: 2 })
    expect(build.mock.calls.map((c) => c[0])).toEqual(['a', 'b', 'c'])
    expect(build).toHaveBeenCalledWith('a', NOW)
    expect(error).toHaveBeenCalled()
    error.mockRestore()
  })

  it('uses buildRequestCard by default', async () => {
    db.joinRequest.findMany.mockResolvedValue([{ id: 'req_priya' }] as never)
    expect(await buildMissingCards(NOW)).toEqual({ built: 1, failed: 0 })
    expect(notifyOwner).toHaveBeenCalledTimes(1)
  })
})
