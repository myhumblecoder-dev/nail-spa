/**
 * The request card against the local Docker Postgres (`pnpm test:db`), with the
 * fake LLM, texts and pushes. Proves the ADR 0094 carry-over: a card build
 * that throws after the hand-over leaves the request WITH_OWNER, and
 * buildMissingCards finishes it; and that racing builders send one notice.
 *
 * The database is shared, so rows carry a per-run id and only those (and the
 * usage rows stamped with this run's odd instant) are removed.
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
const { maybeHandToOwner } = await import('@/lib/joinRequests')
const { llmModel } = await import('@/lib/ai')
const { buildMissingCards, buildRequestCard, factLines, templateSummary } = await import('@/lib/requestCard')

const RUN = `dbtest-card-${process.pid}-${Date.now()}`
// An instant no other run uses, so this run's AiUsage rows can be found and removed.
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
  await prisma.aiUsage.deleteMany({ where: { createdAt: NOW } })
  await prisma.user.deleteMany({ where: { id: { startsWith: RUN } } })
  await prisma.$disconnect()
})

describe('request card (Postgres)', () => {
  it('a build that throws after the hand-over is finished by buildMissingCards', async () => {
    const r = await request('CONFIRMING')
    const boom = async () => {
      throw new Error('model timed out')
    }
    await expect(maybeHandToOwner(r.id, NOW, boom)).rejects.toThrow('model timed out')
    expect(await prisma.joinRequest.findUniqueOrThrow({ where: { id: r.id } })).toMatchObject({
      status: 'WITH_OWNER',
      ownerNotifiedAt: null,
      summary: null,
    })

    const result = await buildMissingCards(NOW)
    expect(result.built).toBeGreaterThanOrEqual(1)

    const row = await prisma.joinRequest.findUniqueOrThrow({ where: { id: r.id } })
    expect(row.ownerNotifiedAt).toEqual(NOW)
    const facts = row.facts as Parameters<typeof factLines>[0]
    expect(facts).toMatchObject({
      version: 1,
      confirmedCount: 1,
      namedCount: 2,
      confirmedBy: { id: memberId, name: MEMBER_NAME },
      warnings: ['unmatched_name'],
    })
    // The fake narrates the fact lines it was handed, so this is the model path.
    expect(row.summary).toBe(factLines(facts).join(' '))
    expect(await prisma.notice.findUnique({ where: { key: `request-card:${r.id}` } })).toMatchObject({ status: 'sent' })
    // Priced as the model sent (LLM_MODEL), even though the fake answers as "fake" (ADR 0095).
    expect(await prisma.aiUsage.count({ where: { createdAt: NOW, purpose: 'card', model: llmModel() } })).toBeGreaterThanOrEqual(1)
    expect((row.facts as { summarySource?: string }).summarySource).toBe('ai')

    // Done means done: a second sweep leaves it alone.
    const usage = await prisma.aiUsage.count({ where: { createdAt: NOW } })
    expect(await buildRequestCard(r.id, NOW)).toBe('skipped')
    expect(await prisma.aiUsage.count({ where: { createdAt: NOW } })).toBe(usage)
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

  it('ceiling of 0: the template is stored and no usage row is written', async () => {
    vi.stubEnv('AI_MONTHLY_CEILING_USD', '0')
    const r = await request('WITH_OWNER')
    const before = await prisma.aiUsage.count()
    expect(await buildRequestCard(r.id, NOW)).toBe('built')
    const row = await prisma.joinRequest.findUniqueOrThrow({ where: { id: r.id } })
    expect(row.summary).toBe(templateSummary(row.facts as Parameters<typeof templateSummary>[0]))
    expect((row.facts as { summarySource?: string }).summarySource).toBe('template')
    expect(await prisma.aiUsage.count()).toBe(before)
  })
})
