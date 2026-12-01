/**
 * `pnpm db:seed` as a process, against the local Docker Postgres
 * (`pnpm test:db`). The seed is run, not imported, so the guard, dotenv
 * loading and the printed invite link are exercised exactly as a developer
 * runs them.
 *
 * It seeds twice rather than resetting: `db push --force-reset` needs a
 * human's consent, and idempotence is what makes a second seed safe anyway.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { config } from 'dotenv'
import { PrismaClient } from '@prisma/client'
import { dayHoldFor, addDays } from '@/lib/booking'
import { hashCode } from '@/lib/codes'
import { identityHmac } from '@/lib/blocklist'
import { inviteState, requestStage } from '@/lib/membership'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
config({ path: join(root, '.env.local'), quiet: true })
config({ path: join(root, '.env'), quiet: true })

// Wednesday 2 Dec 2026, 10:00 in New York.
const NOW = '2026-12-02T10:00:00-05:00'
const TODAY = '2026-12-02'
const NEXT_MONTH = '2027-01-06T10:00:00-05:00'

const PERSONAS = [
  'persona_owner',
  'persona_l1',
  'persona_l2',
  'persona_requester',
  'persona_newcomer',
  'persona_removed',
  'persona_demo',
]

const prisma = new PrismaClient()

function seed(devNow: string) {
  const out = spawnSync(join(root, 'node_modules', '.bin', 'tsx'), ['prisma/seed.ts'], {
    cwd: root,
    env: { ...process.env, DEV_AUTH: '1', DEV_NOW: devNow },
    encoding: 'utf8',
  })
  if (out.status !== 0) throw new Error(`seed failed (${out.status}):\n${out.stdout}\n${out.stderr}`)
  return out.stdout
}

async function counts() {
  return {
    users: await prisma.user.count(),
    services: await prisma.service.count(),
    bookings: await prisma.booking.count(),
    invites: await prisma.invite.count(),
    requests: await prisma.joinRequest.count(),
    confirmations: await prisma.joinConfirmation.count(),
    closedDays: await prisma.closedDay.count(),
    messages: await prisma.message.count(),
    notes: await prisma.clientNote.count(),
    blocked: await prisma.blockedIdentity.count(),
    settings: await prisma.settings.count(),
  }
}

let firstOutput = ''

beforeAll(() => {
  firstOutput = seed(NOW)
}, 60_000)

afterAll(async () => {
  // Leave the developer's database seeded for the real today, as db:seed would.
  seed('')
  await prisma.$disconnect()
}, 60_000)

describe('seed', () => {
  it('prints the dev invite link and the personas', () => {
    expect(firstOutput).toContain('nailspa://i/DEVINVITE0000000000000')
    for (const id of PERSONAS) expect(firstOutput).toContain(id)
  })

  it('creates the seven personas with fixed ids and the tree Yoyo → Kara → Mia', async () => {
    const users = await prisma.user.findMany({ where: { id: { in: PERSONAS } } })
    expect(users.map((u) => u.id).sort()).toEqual([...PERSONAS].sort())
    const byId = Object.fromEntries(users.map((u) => [u.id, u]))

    expect(byId.persona_owner).toMatchObject({ role: 'OWNER', status: 'ACTIVE', depth: 0, phone: '+15555550100' })
    expect(byId.persona_l1).toMatchObject({ name: 'Kara Lee', depth: 1, invitedById: 'persona_owner' })
    expect(byId.persona_l2).toMatchObject({ name: 'Mia Chen', depth: 2, invitedById: 'persona_l1' })
    expect(byId.persona_l2).toMatchObject({ noShowCount: 2, bookingPaused: true })
    expect(byId.persona_requester).toMatchObject({ status: 'PENDING', phone: '+15555550103' })
    expect(byId.persona_newcomer).toMatchObject({ status: 'PENDING', phone: null })
    expect(byId.persona_removed).toMatchObject({ status: 'REMOVED', phone: '+15555550105' })
    expect(byId.persona_demo).toMatchObject({ status: 'ACTIVE', isDemo: true, phone: '+15555550106' })
    // Every seeded number is in the reserved fictional range (ADR 0059).
    for (const u of users) if (u.phone) expect(u.phone).toMatch(/^\+155555501\d\d$/)
  })

  it('gives Kara one upcoming visit: tomorrow at 10:00, holding the day', async () => {
    const upcoming = await prisma.booking.findMany({
      where: { clientId: 'persona_l1', status: 'BOOKED' },
    })
    expect(upcoming).toHaveLength(1)
    expect(upcoming[0]).toMatchObject({ date: addDays(TODAY, 1), startMinute: 600, dayHold: addDays(TODAY, 1) })
  })

  it('writes every dayHold exactly as booking.dayHoldFor says', async () => {
    const bookings = await prisma.booking.findMany({ include: { client: true } })
    const statuses = new Set(bookings.map((b) => b.status))
    expect(statuses).toEqual(new Set(['BOOKED', 'COMPLETED', 'CANCELLED', 'NO_SHOW']))
    for (const b of bookings) {
      expect(b.dayHold).toBe(dayHoldFor(b.status, b.date, { demo: b.client.isDemo }))
    }
    const holds = bookings.map((b) => b.dayHold).filter(Boolean)
    expect(new Set(holds).size).toBe(holds.length)
    expect(bookings.some((b) => b.status === 'COMPLETED' && b.paidAt)).toBe(true)
    expect(bookings.some((b) => b.clientId === 'persona_l2' && b.status === 'COMPLETED' && !b.paidAt)).toBe(true)
  })

  it('seeds the dev invite to Nina’s number, still valid, and an expired one', async () => {
    const dev = await prisma.invite.findUnique({ where: { codeHash: hashCode('DEVINVITE0000000000000') } })
    expect(dev).toMatchObject({ inviterId: 'persona_l1', toPhone: '+15555550104' })
    expect(inviteState(dev!, new Date(NOW))).toBe('valid')
    const states = (await prisma.invite.findMany()).map((i) => inviteState(i, new Date(NOW)))
    expect(states).toContain('expired')
  })

  it('seeds Priya’s request waiting on Kara, with Jen S. matching nobody, due in 47 hours', async () => {
    const req = await prisma.joinRequest.findUnique({
      where: { requesterId: 'persona_requester' },
      include: { confirmations: true },
    })
    expect(req).toMatchObject({ status: 'CONFIRMING', phraseOk: true })
    expect(req!.deadlineAt.getTime() - new Date(NOW).getTime()).toBe(47 * 3600_000)
    expect(requestStage(req!.confirmations, req!.deadlineAt, new Date(NOW))).toBe('confirming')
    const named = Object.fromEntries(req!.confirmations.map((c) => [c.namedAs, c]))
    expect(named['Kara Lee']).toMatchObject({ memberId: 'persona_l1', answer: null })
    expect(named['Jen S.']).toMatchObject({ memberId: null })
  })

  it('seeds a request already with the owner, with facts and a summary', async () => {
    const card = await prisma.joinRequest.findFirst({ where: { status: 'WITH_OWNER' } })
    expect(card?.facts).toBeTruthy()
    expect(card?.summary).toBeTruthy()
  })

  it('closes next Sunday and a three-day range the week after', async () => {
    const days = (await prisma.closedDay.findMany({ orderBy: { date: 'asc' } })).map((d) => d.date)
    expect(days).toEqual(['2026-12-06', '2026-12-14', '2026-12-15', '2026-12-16'])
  })

  it('seeds both threads with one unread message each way, and a note on Mia', async () => {
    for (const clientId of ['persona_l1', 'persona_l2']) {
      const msgs = await prisma.message.findMany({ where: { clientId, readAt: null } })
      expect(msgs.filter((m) => m.fromOwner)).toHaveLength(1)
      expect(msgs.filter((m) => !m.fromOwner)).toHaveLength(1)
    }
    expect(await prisma.clientNote.count({ where: { clientId: 'persona_l2' } })).toBeGreaterThan(0)
  })

  it('blocks Rae by HMAC, never in plaintext', async () => {
    const rows = await prisma.blockedIdentity.findMany()
    const phoneHmac = identityHmac('phone', '+15555550105')
    expect(rows).toContainEqual(expect.objectContaining({ kind: 'phone', valueHmac: phoneHmac, name: 'Rae' }))
    expect(rows.some((r) => r.kind === 'email')).toBe(true)
    for (const r of rows) expect(r.valueHmac).toMatch(/^[0-9a-f]{64}$/)
  })

  it('is idempotent: a second run leaves every count unchanged', async () => {
    const before = await counts()
    seed(NOW)
    expect(await counts()).toEqual(before)
  }, 60_000)

  it('follows the dev clock: a month later Kara’s visit is the new tomorrow, with the same counts', async () => {
    const before = await counts()
    seed(NEXT_MONTH)
    expect(await counts()).toEqual(before)
    const kara = await prisma.booking.findFirst({ where: { clientId: 'persona_l1', status: 'BOOKED' } })
    expect(kara?.date).toBe('2027-01-07')
  }, 60_000)
})
