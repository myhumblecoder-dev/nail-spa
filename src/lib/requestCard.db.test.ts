/**
 * The request card against the local Docker Postgres (`pnpm test:db`), with the
 * fake pushes. Proves the ADR 0094 carry-over: a card build that throws after
 * the hand-over leaves the request WITH_OWNER, and buildMissingCards finishes
 * it; that racing builders send one notice; and that a card the model wrote
 * before ADR 0111 is shown with the template summary over its stored facts.
 *
 * The database is shared, so rows carry a per-run id and only those are removed.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { config } from 'dotenv'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
config({ path: join(root, '.env.local'), quiet: true })
config({ path: join(root, '.env'), quiet: true })

const { prisma } = await import('@/lib/db')
const { assertLocalDatabase } = await import('@/lib/localDbGuard')
const { getOwnerRequest, maybeHandToOwner } = await import('@/lib/joinRequests')
const { buildMissingCards, buildRequestCard, templateSummary } = await import('@/lib/requestCard')

const RUN = `dbtest-card-${process.pid}-${Date.now()}`
const NOW = new Date(Date.UTC(2026, 11, 2, 15, 0, 0, (process.pid % 997) + 1))
const DAY = 24 * 60 * 60 * 1000
const MEMBER_NAME = 'Philippa Quarterbridge'

let memberId = ''
let seq = 0
const requestIds: string[] = []

async function request(status: 'CONFIRMING' | 'WITH_OWNER') {
  seq += 1
  const requester = await prisma.user.create({ data: { id: `${RUN}-req-${seq}`, status: 'PENDING' } })
  const r = await prisma.joinRequest.create({
    data: {
      requesterId: requester.id,
      status,
      nameGiven: 'Test Requester',
      phraseOk: true,
      createdAt: NOW,
      deadlineAt: new Date(NOW.getTime() + 2 * DAY),
      confirmations: {
        create: [
          { namedAs: MEMBER_NAME, memberId, answer: 'YES', note: 'Gym friend, lovely.', respondedAt: NOW, createdAt: NOW },
          { namedAs: 'Jen S.', memberId: null, createdAt: NOW },
        ],
      },
    },
  })
  requestIds.push(r.id)
  return r
}

beforeAll(async () => {
  assertLocalDatabase(process.env.DATABASE_URL)
  // A db-push-only database has no owner, and notifyOwner skips without one.
  // Seeded or not, there must be an owner with a device for the card's push.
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
  const member = await prisma.user.create({
    data: { id: `${RUN}-member`, status: 'ACTIVE', role: 'CLIENT', name: MEMBER_NAME, depth: 1 },
  })
  memberId = member.id
})

afterEach(() => {
  vi.unstubAllEnvs()
})

afterAll(async () => {
  await prisma.notice.deleteMany({ where: { key: { in: requestIds.map((id) => `request-card:${id}`) } } })
  await prisma.user.deleteMany({ where: { id: { startsWith: RUN } } })
  await prisma.$disconnect()
})

describe('request card (Postgres)', () => {
  it('a build that throws after the hand-over is finished by buildMissingCards', async () => {
    const r = await request('CONFIRMING')
    const boom = async () => {
      throw new Error('push timed out')
    }
    await expect(maybeHandToOwner(r.id, NOW, boom)).rejects.toThrow('push timed out')
    expect(await prisma.joinRequest.findUniqueOrThrow({ where: { id: r.id } })).toMatchObject({
      status: 'WITH_OWNER',
      ownerNotifiedAt: null,
      summary: null,
    })

    const result = await buildMissingCards(NOW)
    expect(result.built).toBeGreaterThanOrEqual(1)

    const row = await prisma.joinRequest.findUniqueOrThrow({ where: { id: r.id } })
    expect(row.ownerNotifiedAt).toEqual(NOW)
    const facts = row.facts as Parameters<typeof templateSummary>[0]
    expect(facts).toMatchObject({
      version: 1,
      confirmedCount: 1,
      namedCount: 2,
      confirmedBy: { id: memberId, name: MEMBER_NAME },
      warnings: ['unmatched_name'],
    })
    expect(row.summary).toBe(
      `Test Requester named 2 people; 1 confirmed. ${MEMBER_NAME} said yes: "Gym friend, lovely." No client matched "Jen S."`,
    )
    expect(row.summary).toBe(templateSummary(facts))
    expect(row.facts).not.toHaveProperty('summarySource')
    expect(await prisma.notice.findUnique({ where: { key: `request-card:${r.id}` } })).toMatchObject({ status: 'sent' })

    // Done means done: a second sweep leaves it alone.
    expect(await buildRequestCard(r.id, NOW)).toBe('skipped')
  })

  it('racing builders store one card and send one notice', async () => {
    const r = await request('WITH_OWNER')
    const results = await Promise.all(Array.from({ length: 4 }, () => buildRequestCard(r.id, NOW)))
    expect(results).toContain('built')
    const notices = await prisma.notice.findMany({ where: { key: `request-card:${r.id}` } })
    expect(notices).toHaveLength(1)
    expect(notices[0].attempts).toBe(1)
    expect((await prisma.joinRequest.findUniqueOrThrow({ where: { id: r.id } })).ownerNotifiedAt).toEqual(NOW)
  })

  it('a card the model wrote before ADR 0111: Yoyo sees the template over its stored facts, not the model text', async () => {
    const r = await request('WITH_OWNER')
    expect(await buildRequestCard(r.id, NOW)).toBe('built')
    const built = await prisma.joinRequest.findUniqueOrThrow({ where: { id: r.id } })
    const facts = built.facts as Parameters<typeof templateSummary>[0]
    // What a pre-0111 row looks like: summarySource "ai" in the facts, the model's words in summary.
    await prisma.joinRequest.update({
      where: { id: r.id },
      data: { facts: { ...facts, summarySource: 'ai' }, summary: 'Sure! One of two confirmed; approve her.' },
    })

    const card = await getOwnerRequest(r.id, NOW)
    expect(card).toMatchObject({ summary: templateSummary(facts), summaryIsAi: false })
    expect(card!.facts).not.toHaveProperty('summarySource')
  })
})
