/**
 * submitJoinRequest against the local Docker Postgres (`pnpm test:db`): the
 * one-request-per-account guarantee is `requesterId @unique`, and "a member is
 * asked once" is `@@unique([requestId, memberId])`, so both are proven against
 * a real database, including a burst of concurrent double taps.
 *
 * The database is shared with other work, so the rows here carry a per-run id
 * and only those are removed; no seeded row is changed.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { config } from 'dotenv'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
config({ path: join(root, '.env.local'), quiet: true })
config({ path: join(root, '.env'), quiet: true })

const { prisma } = await import('@/lib/db')
const { assertLocalDatabase } = await import('@/lib/localDbGuard')
const { getSettings } = await import('@/lib/settings')
const {
  submitJoinRequest,
  answerConfirmation,
  maybeHandToOwner,
  decideRequest,
  listOwnerRequests,
  getOwnerRequest,
  withdrawJoinRequest,
  listOpenAsks,
  runRequestDeadlines,
} = await import('@/lib/joinRequests')

type WithdrawResult = Awaited<ReturnType<typeof withdrawJoinRequest>>
type SubmitResult = Awaited<ReturnType<typeof submitJoinRequest>>

const RUN = `dbtest-jr-${process.pid}-${Date.now()}`
const NOW = new Date('2026-12-01T15:00:00Z')
const HOUR = 60 * 60 * 1000
// A name no seeded member is close to, so the match is ours alone.
const MEMBER_NAME = 'Ottoline Brackenridge'

let phrase = ''
let timeoutHours = 48
let termsVersion = 1
let memberId = ''
let seq = 0

// At needs_door: terms accepted and a name (terms/accept needs one). The
// phone is only so the approval's welcome text has somewhere to go until
// S5a makes every notice a push and an in-app record.
async function requester(name: string | null = 'Test Requester') {
  seq += 1
  return prisma.user.create({
    data: {
      id: `${RUN}-req-${seq}`,
      status: 'PENDING',
      name,
      phone: `+1999${String(process.pid).slice(-4).padStart(4, '0')}${String(seq).padStart(3, '0')}`,
      termsVersion,
      termsAcceptedAt: NOW,
    },
  })
}

const body = (over: { phrase?: string; knownMembers?: [string, string] } = {}) => ({
  phrase: over.phrase ?? phrase,
  name: 'Test Requester',
  knownMembers: over.knownMembers ?? ([MEMBER_NAME, 'Jen S.'] as [string, string]),
})

const ip = (n: number) => `${RUN}-ip-${n}`

beforeAll(async () => {
  assertLocalDatabase(process.env.DATABASE_URL)
  const settings = await getSettings()
  phrase = settings.secretPhrase
  timeoutHours = settings.requestTimeoutHours
  termsVersion = settings.termsVersion
  const member = await prisma.user.create({
    data: { id: `${RUN}-member`, status: 'ACTIVE', role: 'CLIENT', name: MEMBER_NAME, depth: 1 },
  })
  memberId = member.id
})

afterAll(async () => {
  await prisma.user.deleteMany({ where: { id: { startsWith: RUN } } })
  await prisma.rateLimit.deleteMany({ where: { key: { contains: RUN } } })
  await prisma.notice.deleteMany({ where: { key: { contains: RUN } } })
  await prisma.$disconnect()
})

describe('submitJoinRequest (Postgres)', () => {
  it('a requester with no name stores nothing and counts nothing (review of #147)', async () => {
    const u = await requester(null)
    expect(await submitJoinRequest(u, body(), NOW, ip(90))).toEqual({ stage: 'needs_door', asks: [], needsName: true })
    expect(await prisma.joinRequest.findUnique({ where: { requesterId: u.id } })).toBeNull()
    expect(await prisma.rateLimit.count({ where: { key: { contains: ip(90) } } })).toBe(0)
  })

  it('stores a CONFIRMING request with its deadline and one row per name', async () => {
    const u = await requester()
    const result = await submitJoinRequest(u, body(), NOW, ip(1))

    const row = await prisma.joinRequest.findUniqueOrThrow({
      where: { requesterId: u.id },
      include: { confirmations: { orderBy: { namedAs: 'asc' } } },
    })
    expect(row).toMatchObject({ status: 'CONFIRMING', phraseOk: true, nameGiven: 'Test Requester' })
    expect(row.deadlineAt).toEqual(new Date(NOW.getTime() + timeoutHours * HOUR))
    expect(row.confirmations.map((c) => [c.namedAs, c.memberId])).toEqual([
      ['Jen S.', null],
      [MEMBER_NAME, memberId],
    ])
    expect(result.asks).toEqual([
      { confirmationId: row.confirmations[1].id, memberId, requesterName: 'Test Requester' },
    ])
  })

  it('asks a member once when both names are them', async () => {
    const u = await requester()
    const result = await submitJoinRequest(u, body({ knownMembers: [MEMBER_NAME, 'Ottoline B.'] }), NOW, ip(2))
    const rows = await prisma.joinConfirmation.findMany({ where: { request: { requesterId: u.id } } })
    expect(rows.map((r) => r.memberId)).toEqual([memberId])
    expect(result.asks).toHaveLength(1)
  })

  it('a wrong phrase is FILTERED with no member attached', async () => {
    const u = await requester()
    const result = await submitJoinRequest(u, body({ phrase: 'letmein' }), NOW, ip(3))
    const row = await prisma.joinRequest.findUniqueOrThrow({ where: { requesterId: u.id }, include: { confirmations: true } })
    expect(row.status).toBe('FILTERED')
    expect(row.confirmations.map((c) => c.memberId)).toEqual([null, null])
    expect(result).toEqual({ stage: 'request_pending', asks: [] })
  })

  it('the 21st attempt from one IP in a day is FILTERED, right phrase or not', async () => {
    const statuses: string[] = []
    for (let i = 0; i < 21; i++) {
      const u = await requester()
      await submitJoinRequest(u, body(), NOW, ip(4))
      statuses.push((await prisma.joinRequest.findUniqueOrThrow({ where: { requesterId: u.id } })).status)
    }
    expect(statuses).toEqual([...Array(20).fill('CONFIRMING'), 'FILTERED'])
  })

  it('one request per account, ever: a later submission changes nothing', async () => {
    const u = await requester()
    await submitJoinRequest(u, body({ phrase: 'letmein' }), NOW, ip(5))
    const again = await submitJoinRequest(u, body(), NOW, ip(5))
    expect(again).toEqual({ stage: 'request_pending', asks: [] })
    const rows = await prisma.joinRequest.findMany({ where: { requesterId: u.id } })
    expect(rows.map((r) => r.status)).toEqual(['FILTERED'])
  })

  it('concurrent double taps store one request and ask once', async () => {
    const u = await requester()
    const results = await Promise.all(Array.from({ length: 8 }, (_, i) => submitJoinRequest(u, body(), NOW, ip(10 + i))))
    expect(results.every((r) => r.stage === 'request_pending')).toBe(true)
    expect(results.flatMap((r) => r.asks)).toHaveLength(1)
    expect(await prisma.joinRequest.count({ where: { requesterId: u.id } })).toBe(1)
  })
})

// S7.2: the answer and the hand-over are conditional updates (one through a
// relation filter), so their race behaviour is proven here, not on mocks.
describe('answering a vouch ask (Postgres)', () => {
  // A CONFIRMING request naming our member and one name that matched nobody.
  async function openRequest(deadlineAt = new Date(NOW.getTime() + timeoutHours * HOUR)) {
    const u = await requester()
    return prisma.joinRequest.create({
      data: {
        requesterId: u.id,
        status: 'CONFIRMING',
        nameGiven: 'Test Requester',
        phraseOk: true,
        createdAt: NOW,
        deadlineAt,
        confirmations: {
          create: [
            { namedAs: MEMBER_NAME, memberId, createdAt: NOW },
            { namedAs: 'Jen S.', memberId: null, createdAt: NOW },
          ],
        },
      },
      include: { confirmations: true },
    })
  }
  const ours = (r: Awaited<ReturnType<typeof openRequest>>) => r.confirmations.find((c) => c.memberId === memberId)!.id

  it('stores the answer, then hands the request over exactly once', async () => {
    const r = await openRequest()
    const result = await answerConfirmation(memberId, ours(r), { answer: 'YES', note: 'Gym friend, lovely.' }, NOW)
    expect(result).toMatchObject({ ok: true, requestId: r.id, confirmation: { state: 'answered' } })
    expect(await prisma.joinConfirmation.findUniqueOrThrow({ where: { id: ours(r) } })).toMatchObject({
      answer: 'YES',
      note: 'Gym friend, lovely.',
      respondedAt: NOW,
    })

    // The card itself is proven in requestCard.db.test.ts; here only the move.
    const noCard = async () => {}
    const handed = await Promise.all(Array.from({ length: 4 }, () => maybeHandToOwner(r.id, NOW, noCard)))
    expect(handed.filter(Boolean)).toHaveLength(1)
    expect((await prisma.joinRequest.findUniqueOrThrow({ where: { id: r.id } })).status).toBe('WITH_OWNER')
  })

  it('concurrent taps: one answer is stored, the rest are already_answered', async () => {
    const r = await openRequest()
    const results = await Promise.all(
      (['YES', 'NO', 'YES', 'NO', 'YES', 'NO'] as const).map((answer) =>
        answerConfirmation(memberId, ours(r), { answer, note: null }, NOW),
      ),
    )
    expect(results.filter((x) => x.ok)).toHaveLength(1)
    expect(results.filter((x) => !x.ok).map((x) => (x.ok ? null : x.error))).toEqual(Array(5).fill('already_answered'))
  })

  it('past the deadline the answer is refused as closed and the row is untouched', async () => {
    const r = await openRequest(NOW)
    expect(await answerConfirmation(memberId, ours(r), { answer: 'YES', note: null }, NOW)).toMatchObject({
      ok: false,
      error: 'closed',
    })
    expect((await prisma.joinConfirmation.findUniqueOrThrow({ where: { id: ours(r) } })).answer).toBeNull()
  })

  it("another member's id is not_found", async () => {
    const r = await openRequest()
    expect(await answerConfirmation(`${RUN}-someone-else`, ours(r), { answer: 'YES', note: null }, NOW)).toMatchObject({
      ok: false,
      error: 'not_found',
    })
  })
})

describe("Yoyo's decision (Postgres, S7.4, ADRs 0070, 0090, 0097)", () => {
  let decideSeq = 0
  let laterMemberId = ''

  beforeAll(async () => {
    const later = await prisma.user.create({
      data: { id: `${RUN}-member-later`, status: 'ACTIVE', role: 'CLIENT', name: 'Philippa Quenby', depth: 1 },
    })
    laterMemberId = later.id
  })

  /** A request handed to Yoyo: the later member said YES first in the list, but answered second. */
  async function withOwner(status: 'WITH_OWNER' | 'CONFIRMING' | 'FILTERED' = 'WITH_OWNER') {
    const u = await requester()
    decideSeq += 1
    const id = `${RUN}-decide-${decideSeq}`
    await prisma.joinRequest.create({
      data: {
        id,
        requesterId: u.id,
        status,
        nameGiven: 'Test Requester',
        phraseOk: status !== 'FILTERED',
        createdAt: NOW,
        deadlineAt: new Date(NOW.getTime() + timeoutHours * HOUR),
        confirmations: {
          create: [
            { namedAs: 'Philippa Quenby', memberId: laterMemberId, answer: 'YES', respondedAt: new Date(NOW.getTime() + 2 * HOUR) },
            { namedAs: MEMBER_NAME, memberId, answer: 'YES', respondedAt: new Date(NOW.getTime() + HOUR) },
          ],
        },
      },
    })
    return { id, userId: u.id }
  }

  const user = (id: string) =>
    prisma.user.findUniqueOrThrow({
      where: { id },
      select: { status: true, depth: true, joinedVia: true, invitedById: true, admittedAt: true },
    })
  const request = (id: string) => prisma.joinRequest.findUnique({ where: { id }, select: { status: true, decidedAt: true } })
  const LATER = new Date(NOW.getTime() + 3 * HOUR)

  it('approve: ACTIVE, depth 2, via REQUEST under the earliest YES; APPROVED; the welcome text keyed once', async () => {
    const r = await withOwner()
    const result = await decideRequest(r.id, 'approve', LATER)
    expect(result).toMatchObject({ ok: true, request: { id: r.id, status: 'APPROVED' } })
    expect(await user(r.userId)).toEqual({
      status: 'ACTIVE',
      depth: 2,
      joinedVia: 'REQUEST',
      invitedById: memberId,
      admittedAt: LATER,
    })
    expect(await request(r.id)).toEqual({ status: 'APPROVED', decidedAt: LATER })
    expect(await prisma.notice.findUnique({ where: { key: `request-approved:${r.id}` } })).not.toBeNull()
  })

  it('approve again: 409 already_decided, nothing changes', async () => {
    const r = await withOwner()
    await decideRequest(r.id, 'approve', LATER)
    const before = await user(r.userId)
    expect(await decideRequest(r.id, 'approve', new Date(LATER.getTime() + HOUR))).toMatchObject({
      status: 409,
      error: 'already_decided',
    })
    expect(await user(r.userId)).toEqual(before)
  })

  it('a requester an invite admitted while the request was open (request deleted, ADR 0090): 404, tree place unchanged', async () => {
    const r = await withOwner()
    // What redeemInvite commits: admitted at depth 2 under the inviter, request gone.
    await prisma.$transaction([
      prisma.user.update({
        where: { id: r.userId },
        data: { status: 'ACTIVE', depth: 2, joinedVia: 'INVITE', invitedById: laterMemberId, admittedAt: NOW },
      }),
      prisma.joinRequest.deleteMany({ where: { requesterId: r.userId } }),
    ])
    const before = await user(r.userId)
    expect(await decideRequest(r.id, 'approve', LATER)).toMatchObject({ status: 404, error: 'not_found' })
    expect(await user(r.userId)).toEqual(before)
  })

  it('a requester already ACTIVE with the request still WITH_OWNER: 409 requester_unavailable, both rolled back', async () => {
    const r = await withOwner()
    await prisma.user.update({
      where: { id: r.userId },
      data: { status: 'ACTIVE', depth: 2, joinedVia: 'INVITE', invitedById: laterMemberId, admittedAt: NOW },
    })
    const before = await user(r.userId)
    expect(await decideRequest(r.id, 'approve', LATER)).toMatchObject({ status: 409, error: 'requester_unavailable' })
    expect(await user(r.userId)).toEqual(before)
    expect(await request(r.id)).toEqual({ status: 'WITH_OWNER', decidedAt: null })
  })

  it('approve and decline racing: exactly one decision, and the user matches it', async () => {
    for (let i = 0; i < 4; i += 1) {
      const r = await withOwner()
      const results = await Promise.all([
        decideRequest(r.id, 'approve', LATER),
        decideRequest(r.id, 'decline', LATER),
        decideRequest(r.id, 'approve', LATER),
      ])
      expect(results.filter((x) => x.ok)).toHaveLength(1)
      expect(results.filter((x) => !x.ok).map((x) => (x.ok ? null : x.error))).toEqual(['already_decided', 'already_decided'])
      const final = (await request(r.id))!.status
      expect((await user(r.userId)).status).toBe(final === 'APPROVED' ? 'ACTIVE' : 'PENDING')
    }
  })

  it('decline: DECLINED, still PENDING, so /me is request_declined', async () => {
    const r = await withOwner()
    expect(await decideRequest(r.id, 'decline', LATER)).toMatchObject({ ok: true, request: { status: 'DECLINED' } })
    expect((await user(r.userId)).status).toBe('PENDING')
    expect(await request(r.id)).toEqual({ status: 'DECLINED', decidedAt: LATER })
  })

  // ADR 0119: nobody named can vouch, so Yoyo decides without waiting 48 hours.
  async function unvouched() {
    const u = await requester()
    decideSeq += 1
    const id = `${RUN}-early-${decideSeq}`
    await prisma.joinRequest.create({
      data: {
        id,
        requesterId: u.id,
        status: 'CONFIRMING',
        nameGiven: 'Test Requester',
        phraseOk: true,
        createdAt: NOW,
        deadlineAt: new Date(NOW.getTime() + timeoutHours * HOUR),
        confirmations: {
          create: [
            { id: `${id}-ours`, namedAs: MEMBER_NAME, memberId, createdAt: NOW },
            { namedAs: 'Made Up Person', memberId: null, createdAt: NOW },
          ],
        },
      },
    })
    return { id, userId: u.id, confirmationId: `${id}-ours` }
  }

  it('CONFIRMING, declined early: DECLINED with decidedAt, the neutral notice, and the confirming stage is over for good', async () => {
    const r = await unvouched()
    expect(await decideRequest(r.id, 'decline', LATER)).toMatchObject({
      ok: true,
      request: { status: 'DECLINED', canDecide: false, summary: null },
    })
    expect(await request(r.id)).toEqual({ status: 'DECLINED', decidedAt: LATER })
    expect((await user(r.userId)).status).toBe('PENDING')
    // (The requester has no device here, so the decline notice is skipped
    // unclaimed; that it is sent is proven in joinRequests.test.ts.)
    const notices = () => prisma.notice.count({ where: { key: { in: [`request-card:${r.id}`, `request-declined:${r.id}`] } } })
    const before = await notices()

    // The member's ask stops counting: gone from her list, an answer is closed.
    expect((await listOpenAsks(memberId, LATER)).map((c) => c.id)).not.toContain(r.confirmationId)
    expect(await answerConfirmation(memberId, r.confirmationId, { answer: 'YES', note: null }, LATER)).toMatchObject({
      ok: false,
      error: 'closed',
    })
    expect(await maybeHandToOwner(r.id, LATER, async () => {})).toBe(false)

    // Past the deadline the cron leaves it alone: no hand-over, no card, no second decline.
    const built: string[] = []
    await runRequestDeadlines(new Date(NOW.getTime() + (timeoutHours + 1) * HOUR), async (id) => {
      built.push(id)
      return 'skipped'
    })
    expect(built).not.toContain(r.id)
    expect(await request(r.id)).toEqual({ status: 'DECLINED', decidedAt: LATER })
    expect(await notices()).toBe(before)
    expect(await prisma.notice.count({ where: { key: `request-card:${r.id}` } })).toBe(0)
    expect(await decideRequest(r.id, 'approve', LATER)).toMatchObject({ status: 409, error: 'already_decided' })
  })

  it('CONFIRMING, approved early: ACTIVE at depth 2 via REQUEST with no YES to hang under; APPROVED', async () => {
    const r = await unvouched()
    expect(await decideRequest(r.id, 'approve', LATER)).toMatchObject({ ok: true, request: { status: 'APPROVED' } })
    expect(await user(r.userId)).toEqual({ status: 'ACTIVE', depth: 2, joinedVia: 'REQUEST', invitedById: null, admittedAt: LATER })
    expect(await request(r.id)).toEqual({ status: 'APPROVED', decidedAt: LATER })
    expect(await answerConfirmation(memberId, r.confirmationId, { answer: 'NO', note: null }, LATER)).toMatchObject({
      ok: false,
      error: 'closed',
    })
  })

  it('the confirming list offers the buttons: canDecide on a CONFIRMING card', async () => {
    const r = await unvouched()
    const card = (await listOwnerRequests('confirming', LATER)).find((c) => c.id === r.id)
    expect(card).toMatchObject({ status: 'CONFIRMING', canDecide: true })
  })

  it('two YES answers in the same instant: invitedBy and the card both name the lower confirmation id (#117)', async () => {
    const u = await requester()
    decideSeq += 1
    const id = `${RUN}-decide-${decideSeq}`
    const at = new Date(NOW.getTime() + HOUR)
    // Stored, and created, higher id first: neither row order nor createdAt may decide the tie.
    await prisma.joinRequest.create({
      data: {
        id,
        requesterId: u.id,
        status: 'WITH_OWNER',
        nameGiven: 'Test Requester',
        phraseOk: true,
        createdAt: NOW,
        deadlineAt: new Date(NOW.getTime() + timeoutHours * HOUR),
      },
    })
    await prisma.joinConfirmation.create({
      data: { id: `${id}-z`, requestId: id, namedAs: 'Philippa Quenby', memberId: laterMemberId, answer: 'YES', respondedAt: at, createdAt: NOW },
    })
    await prisma.joinConfirmation.create({
      data: { id: `${id}-a`, requestId: id, namedAs: MEMBER_NAME, memberId, answer: 'YES', respondedAt: at, createdAt: new Date(NOW.getTime() + 1) },
    })

    // No stored card yet, so this is the card as computed from the rows.
    expect((await getOwnerRequest(id, LATER))!.facts.confirmedBy).toEqual({ id: memberId, name: MEMBER_NAME })
    expect(await decideRequest(id, 'approve', LATER)).toMatchObject({ ok: true })
    expect((await user(u.id)).invitedById).toBe(memberId)
  })

  it('a confirmer who has since deleted her account still becomes invitedBy: the tombstone keeps her id (ADR 0070)', async () => {
    const gone = await prisma.user.create({
      data: { id: `${RUN}-member-gone`, status: 'ACTIVE', role: 'CLIENT', name: 'Gwendolyn Arbuthnot', depth: 1 },
    })
    const u = await requester()
    decideSeq += 1
    const id = `${RUN}-decide-${decideSeq}`
    await prisma.joinRequest.create({
      data: {
        id,
        requesterId: u.id,
        status: 'WITH_OWNER',
        nameGiven: 'Test Requester',
        phraseOk: true,
        createdAt: NOW,
        deadlineAt: new Date(NOW.getTime() + timeoutHours * HOUR),
        confirmations: {
          create: [{ namedAs: 'Gwen A.', memberId: gone.id, answer: 'YES', respondedAt: new Date(NOW.getTime() + HOUR) }],
        },
      },
    })
    // What deleteAccount leaves (src/lib/deletion.ts): the row, nameless, DELETED.
    await prisma.user.update({ where: { id: gone.id }, data: { status: 'DELETED', name: null, phone: null } })

    // The card falls back to the name the requester typed.
    expect((await getOwnerRequest(id, LATER))!.facts.confirmedBy).toEqual({ id: gone.id, name: 'Gwen A.' })
    expect(await decideRequest(id, 'approve', LATER)).toMatchObject({ ok: true })
    expect((await user(u.id)).invitedById).toBe(gone.id)
  })

  it('FILTERED, and FILTERED declined at the deadline: never listed, never shown, never decided, early or not (ADR 0119)', async () => {
    const filtered = await withOwner('FILTERED')
    const lapsed = await withOwner('FILTERED')
    // What the deadline cron does to a FILTERED request: DECLINED, decidedAt left null.
    await prisma.joinRequest.update({ where: { id: lapsed.id }, data: { status: 'DECLINED' } })
    const shown = await withOwner()
    await decideRequest(shown.id, 'decline', LATER)

    const listed = (
      await Promise.all((['with_owner', 'confirming', 'decided'] as const).map((s) => listOwnerRequests(s, LATER)))
    )
      .flat()
      .map((c) => c.id)
    expect(listed).toContain(shown.id)
    expect(listed).not.toContain(filtered.id)
    expect(listed).not.toContain(lapsed.id)
    for (const r of [filtered, lapsed]) {
      expect(await getOwnerRequest(r.id, LATER)).toBeNull()
      expect(await decideRequest(r.id, 'approve', LATER)).toMatchObject({ status: 404, error: 'not_found' })
      expect((await user(r.userId)).status).toBe('PENDING')
    }
  })
})

// ADR 0119: a pending request may be withdrawn and sent again, up to the cap.
describe('withdrawing a request (Postgres, ADR 0119)', () => {
  const count = (userId: string) =>
    prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { joinRequestCount: true } }).then((u) => u.joinRequestCount)

  it('withdraw: the request and its confirmations go, the ask leaves the member\'s list, and a corrected one can be sent', async () => {
    const u = await requester()
    const first = await submitJoinRequest(u, body(), NOW, ip(40))
    expect(first.asks).toHaveLength(1)
    const { confirmationId } = first.asks[0]
    expect(await count(u.id)).toBe(1)

    expect(await withdrawJoinRequest(u.id)).toEqual({ ok: true, stage: 'needs_door' })
    expect(await prisma.joinRequest.count({ where: { requesterId: u.id } })).toBe(0)
    expect(await prisma.joinConfirmation.count({ where: { id: confirmationId } })).toBe(0)
    expect((await listOpenAsks(memberId, NOW)).map((c) => c.id)).not.toContain(confirmationId)
    expect(await answerConfirmation(memberId, confirmationId, { answer: 'YES', note: null }, NOW)).toMatchObject({
      ok: false,
      error: 'not_found',
    })

    const again = await submitJoinRequest(u, body(), NOW, ip(40))
    expect(again).toMatchObject({ stage: 'request_pending' })
    expect(again.asks).toHaveLength(1)
    expect(await count(u.id)).toBe(2)
  })

  it('a FILTERED request withdraws with the same answer as a real one', async () => {
    const real = await requester()
    const filtered = await requester()
    await submitJoinRequest(real, body(), NOW, ip(41))
    await submitJoinRequest(filtered, body({ phrase: 'letmein' }), NOW, ip(41))
    expect(await withdrawJoinRequest(filtered.id)).toEqual(await withdrawJoinRequest(real.id))
    expect(await prisma.joinRequest.count({ where: { requesterId: { in: [real.id, filtered.id] } } })).toBe(0)
  })

  it('a request with Yoyo withdraws too: the card is gone from her list and its detail is 404', async () => {
    const u = await requester()
    await submitJoinRequest(u, body(), NOW, ip(42))
    const { id } = await prisma.joinRequest.update({ where: { requesterId: u.id }, data: { status: 'WITH_OWNER' } })
    expect(await withdrawJoinRequest(u.id)).toEqual({ ok: true, stage: 'needs_door' })
    expect((await listOwnerRequests('with_owner', NOW)).map((c) => c.id)).not.toContain(id)
    expect(await getOwnerRequest(id, NOW)).toBeNull()
    expect(await decideRequest(id, 'approve', NOW)).toMatchObject({ status: 404, error: 'not_found' })
  })

  it('three requests at most: the third cannot be withdrawn, and a fourth would be FILTERED', async () => {
    const u = await requester()
    for (let i = 0; i < 2; i += 1) {
      await submitJoinRequest(u, body(), NOW, ip(43))
      expect(await withdrawJoinRequest(u.id)).toEqual({ ok: true, stage: 'needs_door' })
    }
    await submitJoinRequest(u, body(), NOW, ip(43))
    expect(await count(u.id)).toBe(3)
    expect(await withdrawJoinRequest(u.id)).toMatchObject({ ok: false, status: 409, error: 'request_limit' })
    expect((await prisma.joinRequest.findUniqueOrThrow({ where: { requesterId: u.id } })).status).toBe('CONFIRMING')

    // Should the third ever go some other way, the fourth try of the phrase tells nothing.
    await prisma.joinRequest.delete({ where: { requesterId: u.id } })
    const fourth = await submitJoinRequest(u, body(), NOW, ip(43))
    expect(fourth).toEqual({ stage: 'request_pending', asks: [] })
    expect(await prisma.joinRequest.findUniqueOrThrow({ where: { requesterId: u.id } })).toMatchObject({
      status: 'FILTERED',
      phraseOk: true,
    })
  })

  it('a request from before the count existed counts as one when withdrawn', async () => {
    const u = await requester()
    await submitJoinRequest(u, body(), NOW, ip(44))
    await prisma.user.update({ where: { id: u.id }, data: { joinRequestCount: 0 } })
    await withdrawJoinRequest(u.id)
    expect(await count(u.id)).toBe(1)
  })

  it('a declined request is final: not_pending, and it stays', async () => {
    const u = await requester()
    await submitJoinRequest(u, body(), NOW, ip(45))
    await prisma.joinRequest.update({ where: { requesterId: u.id }, data: { status: 'DECLINED', decidedAt: NOW } })
    expect(await withdrawJoinRequest(u.id)).toMatchObject({ ok: false, status: 409, error: 'not_pending', stage: 'request_declined' })
    expect(await prisma.joinRequest.count({ where: { requesterId: u.id } })).toBe(1)
  })

  it('concurrent withdraws and resends serialise on the user row: no deadlock, one request or none, counted right', async () => {
    const u = await requester()
    await submitJoinRequest(u, body(), NOW, ip(46))
    const results = await Promise.all([
      withdrawJoinRequest(u.id),
      submitJoinRequest(u, body(), NOW, ip(46)),
      withdrawJoinRequest(u.id),
      submitJoinRequest(u, body(), NOW, ip(46)),
    ])
    const [w1, s1, w2, s2] = results as [WithdrawResult, SubmitResult, WithdrawResult, SubmitResult]
    // Each withdraw either took the request back or found none (a success either way).
    expect(w1).toEqual({ ok: true, stage: 'needs_door' })
    expect(w2).toEqual({ ok: true, stage: 'needs_door' })
    expect(await prisma.joinRequest.count({ where: { requesterId: u.id } })).toBeLessThanOrEqual(1)
    // Every stored request was counted (a stored one asks our member), and nothing else.
    const stored = [s1, s2].filter((r) => r.asks.length === 1).length
    expect(await count(u.id)).toBe(1 + stored)
  })
})
