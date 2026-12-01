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
const { submitJoinRequest } = await import('@/lib/joinRequests')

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

async function requester() {
  seq += 1
  return prisma.user.create({
    data: {
      id: `${RUN}-req-${seq}`,
      status: 'PENDING',
      phone: `+1999${String(process.pid).slice(-4).padStart(4, '0')}${String(seq).padStart(3, '0')}`,
      phoneVerifiedAt: NOW,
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
  await prisma.$disconnect()
})

describe('submitJoinRequest (Postgres)', () => {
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

  it('the sixth attempt from one IP in a day is FILTERED, right phrase or not', async () => {
    const statuses: string[] = []
    for (let i = 0; i < 6; i++) {
      const u = await requester()
      await submitJoinRequest(u, body(), NOW, ip(4))
      statuses.push((await prisma.joinRequest.findUniqueOrThrow({ where: { requesterId: u.id } })).status)
    }
    expect(statuses).toEqual(['CONFIRMING', 'CONFIRMING', 'CONFIRMING', 'CONFIRMING', 'CONFIRMING', 'FILTERED'])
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
