import { describe, it, expect, vi, beforeEach } from 'vitest'
import { prisma } from '@/lib/db'
import { notifyOwner } from '@/lib/notify'
import {
  REQUEST_SELECT,
  buildMissingCards,
  buildRequestCard,
  computeFacts,
  templateSummary,
  type CardFacts,
  type CardInput,
} from './requestCard'

vi.mock('@/lib/db', () => ({
  prisma: {
    settings: { upsert: vi.fn() },
    joinRequest: { findUnique: vi.fn(), findMany: vi.fn(), updateMany: vi.fn() },
    user: { findMany: vi.fn() },
    blockedIdentity: { findMany: vi.fn() },
  },
}))
vi.mock('@/lib/notify', () => ({ notifyOwner: vi.fn() }))

const db = vi.mocked(prisma, true)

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

  // The app shows facts.people[i].note as it is (RequestCardView), so the
  // facts themselves carry the cleaned note, not only the summary (#166 review).
  it("a member's note in the facts loses bidi and invisible characters; only-hidden is no note", () => {
    const facts = computeFacts(
      input({
        confirmations: [
          { id: 'c1', namedAs: 'Kara Lee', member: kara, answer: 'YES', note: ' \u202EGym\u200B friend,\nlovely.\u2066 ', respondedAt: NOW },
          { id: 'c2', namedAs: 'Mia Chen', member: mia, answer: 'NO', note: '\u200B\u202E\u3164 ', respondedAt: NOW },
        ],
      }),
      NOW,
    )
    expect(facts.people.map((p) => p.note)).toEqual(['Gym friend,\nlovely.', null])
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
    expect(facts.similarNames).toEqual(['Pria Shah', 'Priya Shaw', 'shah, priya'])
  })

  it('similar names come out in one fixed order, whatever order the database returned them in (ADR 0111)', () => {
    const removed = ['Priya Shaw', 'Rae', null]
    const blocked = ['shah, priya', 'Pria Shah', 'pria shah']
    const a = computeFacts(input({ removedNames: removed, blockedNames: blocked }), NOW)
    const b = computeFacts(input({ removedNames: [...blocked].reverse(), blockedNames: [...removed].reverse() }), NOW)
    expect(a.similarNames).toEqual(['Pria Shah', 'Priya Shaw', 'shah, priya'])
    expect(b.similarNames).toEqual(a.similarNames)
    expect(templateSummary(b)).toBe(templateSummary(a))
  })
})

describe('templateSummary: the whole summary, in plain words (ADR 0111)', () => {
  const yes = (id: string, member: typeof kara, note: string | null = null) => ({
    id, namedAs: member.name, member, answer: 'YES' as const, note, respondedAt: NOW,
  })
  const no = (id: string, member: typeof kara, note: string | null = null) => ({
    id, namedAs: member.name, member, answer: 'NO' as const, note, respondedAt: NOW,
  })
  const silent = (id: string, member: typeof kara) => ({
    id, namedAs: member.name, member, answer: null, note: null, respondedAt: null,
  })
  const summary = (over: Partial<CardInput>) => templateSummary(computeFacts(input(over), NOW))

  it('both confirmed', () => {
    expect(summary({ confirmations: [yes('c1', kara, 'Gym friend, lovely.'), yes('c2', mia)] })).toBe(
      'Priya Shah named 2 people; both confirmed. Kara Lee said yes: "Gym friend, lovely." Mia Chen said yes.',
    )
  })

  it('one said no, with a note', () => {
    expect(summary({ confirmations: [yes('c1', kara), no('c2', mia, 'Never met her')] })).toBe(
      'Priya Shah named 2 people; 1 confirmed. Kara Lee said yes. Mia Chen said no: "Never met her".',
    )
  })

  it('no one answered by the 48-hour deadline', () => {
    expect(summary({ deadlineAt: NOW, confirmations: [silent('c1', kara), silent('c2', mia)] })).toBe(
      "Priya Shah named 2 people; none confirmed. Kara Lee and Mia Chen didn't answer by the deadline.",
    )
  })

  it('a name that matched no client', () => {
    expect(summary({})).toBe(
      'Priya Shah named 2 people; 1 confirmed. Kara Lee said yes: "Gym friend, lovely." No client matched "Jen S."',
    )
  })

  it('a similar-name warning (a removed client)', () => {
    expect(summary({ confirmations: [yes('c1', kara), yes('c2', mia)], removedNames: ['Priya Shaw'] })).toBe(
      'Priya Shah named 2 people; both confirmed. Kara Lee said yes. Mia Chen said yes. ' +
        'Similar to someone removed or blocked: "Priya Shaw".',
    )
  })

  it('a blocked match, and a note on several lines read as one', () => {
    expect(
      summary({
        deadlineAt: NOW,
        confirmations: [no('c1', kara, '  Not sure.\nMaybe from work?  '), silent('c2', mia)],
        blockedNames: ['Pria Shah', 'Priyanka Sharma'],
      }),
    ).toBe(
      "Priya Shah named 2 people; none confirmed. Kara Lee said no: \"Not sure. Maybe from work?\" Mia Chen didn't answer by the deadline. " +
        'Similar to someone removed or blocked: "Pria Shah".',
    )
  })

  // Only Yoyo reads the card, but a member typed the note: a direction
  // override or an invisible character could make it read as something else,
  // so they go, the way personName refuses them in names (issue #151).
  it("a member's note loses bidi controls and invisible characters; the words stay", () => {
    const hidden =
      '\u202EGym\u200B friend\u2066,\u2069 lov\u00ADely\uFEFF\u2060.\u200E\u200F\u061C\u3164\u115F\u034F\u0007'
    expect(summary({ confirmations: [yes('c1', kara, hidden), yes('c2', mia)] })).toBe(
      'Priya Shah named 2 people; both confirmed. Kara Lee said yes: "Gym friend, lovely." Mia Chen said yes.',
    )
  })

  it('a note that is only invisible characters reads as no note', () => {
    expect(summary({ confirmations: [yes('c1', kara, '\u200B\u202E\u3164'), yes('c2', mia)] })).toBe(
      'Priya Shah named 2 people; both confirmed. Kara Lee said yes. Mia Chen said yes.',
    )
  })

  it('deterministic: the same facts give the same words on every run (ADR 0111)', () => {
    const inputs = [
      input({ removedNames: ['Priya Shaw'] }),
      input({ confirmations: [yes('c1', kara, 'Gym friend, lovely.'), yes('c2', mia)] }),
      input({ deadlineAt: NOW, confirmations: [silent('c1', kara), no('c2', mia, 'Never\nmet her')], blockedNames: ['Pria Shah'] }),
    ]
    for (const given of inputs) {
      const first = templateSummary(computeFacts(given, NOW))
      const runs = Array.from({ length: 50 }, () => templateSummary(computeFacts(structuredClone(given), NOW)))
      expect(new Set(runs)).toEqual(new Set([first]))
    }
  })

  it('a card stored with a model summary (summarySource "ai") still renders from its facts', () => {
    const stored = { ...computeFacts(input(), NOW), summarySource: 'ai' } as CardFacts
    expect(templateSummary(stored)).toBe(summary({}))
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
  db.settings.upsert.mockResolvedValue({ timezone: 'America/New_York', address: ADDRESS, addressNote: OWNER_NOTE } as never)
  db.joinRequest.findUnique.mockResolvedValue(row() as never)
  db.joinRequest.updateMany.mockResolvedValue({ count: 1 } as never)
  db.user.findMany.mockResolvedValue([{ name: 'Rae' }] as never)
  db.blockedIdentity.findMany.mockResolvedValue([{ name: 'Rae' }] as never)
  vi.mocked(notifyOwner).mockResolvedValue({ status: 'sent', channels: ['push'] })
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

  it('stores the facts and the template summary once, then pushes the owner "New request" with its route key', async () => {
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
      // No summarySource: there is only the template (ADR 0111).
      data: { facts, summary: templateSummary(facts) },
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

  it('the summary is the template over the stored facts: no provider is called (ADR 0111)', async () => {
    await buildRequestCard('req_priya', NOW)
    const stored = db.joinRequest.updateMany.mock.calls[0][0].data as { facts: CardFacts; summary: string }
    expect(stored.summary).toBe(
      'Priya Shah named 2 people; 1 confirmed. Kara Lee said yes: "Gym friend, lovely." No client matched "Jen S."',
    )
    expect(stored.summary).toBe(templateSummary(stored.facts))
    expect(stored.facts).not.toHaveProperty('summarySource')
  })

  it.each([
    ['still confirming', { status: 'CONFIRMING' }],
    ['decided', { status: 'APPROVED' }],
    ['filtered: never reaches Yoyo', { status: 'FILTERED' }],
    ['already notified', { ownerNotifiedAt: NOW }],
  ])('%s: nothing is built or sent', async (_name, over) => {
    db.joinRequest.findUnique.mockResolvedValue(row(over) as never)
    expect(await buildRequestCard('req_priya', NOW)).toBe('skipped')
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

  it('card stored (by the model, before ADR 0111) but the owner was never notified: notify from the stored facts', async () => {
    const stored = { ...computeFacts(input(), NOW), summarySource: 'ai' }
    db.joinRequest.findUnique.mockResolvedValue(row({ facts: stored, summary: 'Stored.' }) as never)
    expect(await buildRequestCard('req_priya', NOW)).toBe('built')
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
      .mockRejectedValueOnce(new Error('db timed out'))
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
