/**
 * The cron tick against the local Docker Postgres (`pnpm test:db`), with the
 * fake push provider. Proves the S11.2 carry-overs on real rows:
 * every way a request can be left CONFIRMING reaches Yoyo at its deadline
 * (ADR 0094), WITH_OWNER requests with no card get one (ADR 0095), a FILTERED
 * request declined by the tick never appears in Yoyo's lists (ADR 0097), and
 * two ticks, one after the other or at once, send each notice once.
 *
 * The tick works on the whole database, so it runs at an instant long before
 * anything seeded or made by hand (`NOW`): only this file's rows are due. The
 * database is shared, so rows carry a per-run id and only those (and the usage
 * rows stamped with this run's odd instant) are removed.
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
const { runDueJobs } = await import('@/lib/jobs')
const { listOwnerRequests, getOwnerRequest } = await import('@/lib/joinRequests')
const outbox = await import('@/lib/outbox')

const RUN = `dbtest-tick-${process.pid}-${Date.now()}`
// Long before anything seeded, and an instant no other run uses.
const NOW = new Date(Date.UTC(2026, 2, 10, 15, 0, 0, (process.pid % 997) + 1))
const HOUR = 60 * 60 * 1000
const PAST = new Date(NOW.getTime() - HOUR)
const FUTURE = new Date(NOW.getTime() + 24 * HOUR)
const CREATED = new Date(NOW.getTime() - 47 * HOUR)

let seq = 0
const requestIds: string[] = []
const confirmationIds: string[] = []
// Every test person has a device: a notice is a push (plus a record line for
// an active client), and there are no texts (ADR 0110).
const deviceOf = (userId: string) => `${userId}-device`
const withDevice = (id: string) => ({ id, deviceTokens: { create: { token: deviceOf(id), apnsEnv: 'sandbox' } } })

async function member(status: 'ACTIVE' | 'REMOVED' = 'ACTIVE') {
  return prisma.user.create({
    data: { ...withDevice(`${RUN}-m-${++seq}`), status, role: 'CLIENT', name: `Member ${seq}`, depth: 1 },
  })
}

type Named = { memberId: string | null; answer?: 'YES' | 'NO'; respondedAt?: Date }

async function request(
  status: 'CONFIRMING' | 'WITH_OWNER' | 'FILTERED',
  deadlineAt: Date,
  named: Named[],
) {
  const requester = await prisma.user.create({
    data: { ...withDevice(`${RUN}-req-${++seq}`), status: 'PENDING' },
  })
  const r = await prisma.joinRequest.create({
    data: {
      requesterId: requester.id,
      status,
      nameGiven: 'Test Requester',
      phraseOk: status !== 'FILTERED',
      createdAt: CREATED,
      deadlineAt,
      confirmations: {
        create: named.map((n, i) => ({ namedAs: `Named ${i}`, createdAt: CREATED, ...n })),
      },
    },
    include: { confirmations: { select: { id: true } } },
  })
  requestIds.push(r.id)
  confirmationIds.push(...r.confirmations.map((c) => c.id))
  return {
    id: r.id,
    requesterId: requester.id,
    confirmationIds: r.confirmations.map((c) => c.id),
    memberIds: named.map((n) => n.memberId),
  }
}

const state = (id: string) =>
  prisma.joinRequest.findUniqueOrThrow({
    where: { id },
    select: { status: true, decidedAt: true, ownerNotifiedAt: true, summary: true },
  })
const notice = (key: string) => prisma.notice.findUnique({ where: { key } })
const sentOnce = async (key: string) => expect(await notice(key)).toMatchObject({ status: 'sent', attempts: 1 })
/** The fake pushes to this person's device. */
const pushedTo = (userId: string) => outbox.list({ to: deviceOf(userId) })

/** A request handed to Yoyo by the tick: WITH_OWNER, card stored, owner told once. */
async function expectCarded(id: string) {
  expect(await state(id)).toMatchObject({ status: 'WITH_OWNER', decidedAt: null, ownerNotifiedAt: NOW })
  expect((await state(id)).summary).toEqual(expect.any(String))
  await sentOnce(`request-card:${id}`)
}

beforeAll(async () => {
  assertLocalDatabase(process.env.DATABASE_URL)
  // Same as requestCard.db.test: the card's push needs an owner with a device.
  if (!(await prisma.user.findFirst({ where: { role: 'OWNER' } }))) {
    await prisma.user.create({
      data: {
        id: `${RUN}-owner`,
        role: 'OWNER',
        status: 'ACTIVE',
        name: 'Test Owner',
        depth: 0,
        deviceTokens: { create: { token: `${RUN}-device`, apnsEnv: 'sandbox' } },
      },
    })
  }
})

afterAll(async () => {
  const keys = [
    ...requestIds.flatMap((id) => [`request-card:${id}`, `request-declined:${id}`]),
    ...confirmationIds.map((id) => `vouch-ask:${id}`),
  ]
  await prisma.notice.deleteMany({ where: { key: { in: keys } } })
  await prisma.user.deleteMany({ where: { id: { startsWith: RUN } } })
  await prisma.$disconnect()
})

describe('the tick and join requests (Postgres)', () => {
  // Built once, ticked once, then asserted case by case: the tick is global.
  let noMatch: Awaited<ReturnType<typeof request>>
  let lostHandOver: Awaited<ReturnType<typeof request>>
  let lostHandOverLapsed: Awaited<ReturnType<typeof request>>
  let removedMember: Awaited<ReturnType<typeof request>>
  let cardless: Awaited<ReturnType<typeof request>>
  let filtered: Awaited<ReturnType<typeof request>>
  let filteredLive: Awaited<ReturnType<typeof request>>
  let lostAsk: Awaited<ReturnType<typeof request>>
  let waiting: Awaited<ReturnType<typeof request>>
  let removedId = ''
  let first: Awaited<ReturnType<typeof runDueJobs>>

  beforeAll(async () => {
    const active = await member()
    const quiet = await member()
    const removed = await member('REMOVED')
    removedId = removed.id

    // Carry-over 1: the three ways a request is left CONFIRMING (ADR 0094).
    noMatch = await request('CONFIRMING', PAST, [{ memberId: null }, { memberId: null }])
    lostHandOver = await request('CONFIRMING', FUTURE, [
      { memberId: active.id, answer: 'YES', respondedAt: CREATED },
      { memberId: null },
    ])
    lostHandOverLapsed = await request('CONFIRMING', PAST, [
      { memberId: quiet.id, answer: 'NO', respondedAt: CREATED },
    ])
    removedMember = await request('CONFIRMING', PAST, [
      { memberId: active.id, answer: 'YES', respondedAt: CREATED },
      { memberId: removed.id },
    ])
    // Carry-over 2: WITH_OWNER with no card and no owner notice (ADR 0095).
    cardless = await request('WITH_OWNER', PAST, [{ memberId: active.id, answer: 'YES', respondedAt: CREATED }])
    // Carry-over 3: FILTERED past its deadline; and one still inside it.
    filtered = await request('FILTERED', PAST, [{ memberId: null }, { memberId: null }])
    filteredLive = await request('FILTERED', FUTURE, [{ memberId: null }, { memberId: null }])
    // The S7.1 carry-over: a live ask whose after() send was lost.
    lostAsk = await request('CONFIRMING', FUTURE, [{ memberId: quiet.id }, { memberId: null }])
    // A live request still waiting on an answer: left alone.
    waiting = await request('CONFIRMING', FUTURE, [
      { memberId: active.id, answer: 'YES', respondedAt: CREATED },
      { memberId: quiet.id },
    ])
    // Its ask went out at submit time.
    await prisma.notice.create({
      data: { key: `vouch-ask:${waiting.confirmationIds[1]}`, channel: 'push', status: 'sent', attempts: 1, sentAt: CREATED },
    })

    first = await runDueJobs(NOW)
  })

  it('a request with no matched member is handed to Yoyo at its deadline, with its card', async () => {
    await expectCarded(noMatch.id)
  })

  it('a hand-over lost before its status update is finished by the tick, even before the deadline', async () => {
    await expectCarded(lostHandOver.id)
    await expectCarded(lostHandOverLapsed.id)
  })

  it('a matched member who stopped being a member before answering does not hold it past the deadline', async () => {
    await expectCarded(removedMember.id)
    // …and is never asked again.
    expect(await notice(`vouch-ask:${removedMember.confirmationIds[1]}`)).toBeNull()
    expect(pushedTo(removedId)).toEqual([])
  })

  it('a WITH_OWNER request whose card was never sent gets it (buildMissingCards, ADR 0095)', async () => {
    await expectCarded(cardless.id)
  })

  it('FILTERED past its deadline: DECLINED, decidedAt null, the neutral push once', async () => {
    expect(await state(filtered.id)).toMatchObject({ status: 'DECLINED', decidedAt: null, ownerNotifiedAt: null })
    await sentOnce(`request-declined:${filtered.id}`)
    expect(pushedTo(filtered.requesterId)).toHaveLength(1)
    // Never admitted, so no thread: no record line (ADR 0110).
    expect(await prisma.message.count({ where: { clientId: filtered.requesterId } })).toBe(0)
    expect(await state(filteredLive.id)).toMatchObject({ status: 'FILTERED' })
  })

  it('a FILTERED request the tick declined never appears in any of Yoyo’s lists or her detail (ADR 0097)', async () => {
    const listed = (
      await Promise.all((['with_owner', 'confirming', 'decided'] as const).map((s) => listOwnerRequests(s, NOW)))
    )
      .flat()
      .map((c) => c.id)
    expect(listed).toContain(noMatch.id)
    expect(listed).not.toContain(filtered.id)
    expect(listed).not.toContain(filteredLive.id)
    expect(await getOwnerRequest(filtered.id, NOW)).toBeNull()
  })

  it('a vouch ask lost with its after() is sent once; one already sent is not repeated', async () => {
    await sentOnce(`vouch-ask:${lostAsk.confirmationIds[0]}`)
    // `quiet` is named in both: only lostAsk's ask goes to her device.
    const asks = pushedTo(lostAsk.memberIds[0]!)
    expect(asks).toHaveLength(1)
    expect(asks[0].route).toBe(`/confirmations/${lostAsk.confirmationIds[0]}`)
    expect(await state(waiting.id)).toMatchObject({ status: 'CONFIRMING' })
    expect(await state(lostAsk.id)).toMatchObject({ status: 'CONFIRMING' })
  })

  it('reports what it did', () => {
    expect(first.jobs.requestDeadlines).toEqual({ sent: 6, skipped: 0, failed: 0 })
    expect(first.jobs.vouchAsks).toMatchObject({ sent: 1, failed: 0 })
    expect(first.jobs.rateLimitCleanup).toEqual({ sent: 0, skipped: 0, failed: 0 })
  })

  it('a second tick sends nothing new: the cron decline is skipped, the rest is done', async () => {
    const before = outbox.list().length
    const second = await runDueJobs(NOW)
    expect(outbox.list().length).toBe(before)
    expect(second.jobs.requestDeadlines).toEqual({ sent: 0, skipped: 1, failed: 0 })
    expect(second.jobs.vouchAsks.sent).toBe(0)
    await sentOnce(`request-declined:${filtered.id}`)
    await sentOnce(`request-card:${noMatch.id}`)
  })
})

describe('overlapping ticks (Postgres)', () => {
  it('two ticks at once: every notice is sent once, and between them one is reported per event', async () => {
    const reqs = [
      await request('CONFIRMING', PAST, [{ memberId: null }]),
      await request('CONFIRMING', PAST, [{ memberId: null }]),
      await request('FILTERED', PAST, [{ memberId: null }]),
      await request('FILTERED', PAST, [{ memberId: null }]),
    ]
    const before = outbox.list().length

    const [a, b] = await Promise.all([runDueJobs(NOW), runDueJobs(NOW)])

    for (const r of reqs.slice(0, 2)) await expectCarded(r.id)
    for (const r of reqs.slice(2)) {
      expect(await state(r.id)).toMatchObject({ status: 'DECLINED', decidedAt: null })
      await sentOnce(`request-declined:${r.id}`)
      expect(pushedTo(r.requesterId)).toHaveLength(1)
    }
    // Two cards and two declines, each sent by exactly one of the ticks.
    expect(a.jobs.requestDeadlines.sent + b.jobs.requestDeadlines.sent).toBe(4)
    expect(a.jobs.requestDeadlines.failed + b.jobs.requestDeadlines.failed).toBe(0)
    // Two cards and two declines went out, nothing more: a push each.
    expect(outbox.list().length - before).toBe(4)
  })
})
