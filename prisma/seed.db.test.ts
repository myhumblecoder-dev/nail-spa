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
import { candidatesFor, identityHmac } from '@/lib/blocklist'
import { admissionStage, canInvite, inviteState, isBlocked, requestStage } from '@/lib/membership'
import { templateSummary, type CardFacts } from '@/lib/requestCard'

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
    devices: await prisma.deviceToken.count(),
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

  // No phone step and no codes (ADR 0110): sign-in is the persona picker.
  it('prints no phone code and no phone numbers', () => {
    expect(firstOutput).not.toMatch(/phone|code with the fake provider/i)
    expect(firstOutput).not.toMatch(/\+1555/)
  })

  it('starts every persona at its stage, Nina at needs_terms with a name', async () => {
    const [users, settings] = await Promise.all([
      prisma.user.findMany({ where: { id: { in: PERSONAS } }, include: { joinRequest: { select: { status: true } } } }),
      prisma.settings.findUniqueOrThrow({ where: { id: 1 } }),
    ])
    const stages = Object.fromEntries(users.map((u) => [u.id, admissionStage(u, u.joinRequest, settings.termsVersion)]))
    expect(stages).toEqual({
      persona_owner: 'active',
      persona_l1: 'active',
      persona_l2: 'active',
      persona_requester: 'request_pending',
      persona_newcomer: 'needs_terms',
      persona_removed: 'removed',
      persona_demo: 'active',
    })
    expect(users.find((u) => u.id === 'persona_newcomer')).toMatchObject({ name: 'Nina', termsVersion: null })
  })

  it('creates the seven personas with fixed ids and the tree Yoyo → Kara → Mia', async () => {
    const users = await prisma.user.findMany({ where: { id: { in: PERSONAS } } })
    expect(users.map((u) => u.id).sort()).toEqual([...PERSONAS].sort())
    const byId = Object.fromEntries(users.map((u) => [u.id, u]))

    expect(byId.persona_owner).toMatchObject({ role: 'OWNER', status: 'ACTIVE', depth: 0 })
    expect(byId.persona_l1).toMatchObject({ name: 'Kara Lee', depth: 1, invitedById: 'persona_owner' })
    expect(byId.persona_l2).toMatchObject({ name: 'Mia Chen', depth: 2, invitedById: 'persona_l1' })
    expect(byId.persona_l2).toMatchObject({ noShowCount: 2, bookingPaused: true })
    expect(byId.persona_requester).toMatchObject({ status: 'PENDING' })
    expect(byId.persona_newcomer).toMatchObject({ status: 'PENDING' })
    expect(byId.persona_removed).toMatchObject({ status: 'REMOVED' })
    expect(byId.persona_demo).toMatchObject({ status: 'ACTIVE', isDemo: true })
  })

  // No phone numbers at all (ADR 0110): with the text channel gone, Kara's
  // was the last. Re-seeding clears one an older seed left on her.
  it('writes no phone and no phoneVerifiedAt on anyone', async () => {
    const users = await prisma.user.findMany({ where: { id: { in: [...PERSONAS, 'seed_requester_jamie'] } } })
    expect(users.filter((u) => u.phone !== null).map((u) => u.id)).toEqual([])
    expect(users.filter((u) => u.phoneVerifiedAt !== null).map((u) => u.id)).toEqual([])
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

  // ADR 0110: an invite is a link bound to nothing but its code, so whoever
  // opens the dev invite first (Nina, or any persona or new account) gets in.
  it('seeds the dev invite from Kara, still valid and bound to no number, and an expired one', async () => {
    const dev = await prisma.invite.findUnique({ where: { codeHash: hashCode('DEVINVITE0000000000000') } })
    expect(dev).toMatchObject({ inviterId: 'persona_l1', inviteeName: 'Nina', toPhone: '' })
    expect(inviteState(dev!, new Date(NOW))).toBe('valid')
    const states = (await prisma.invite.findMany()).map((i) => inviteState(i, new Date(NOW)))
    expect(states).toContain('expired')
    const seeded = await prisma.invite.findMany({ where: { id: { in: ['inv_kara_nina', 'inv_kara_expired'] } } })
    expect(seeded).toHaveLength(2)
    for (const invite of seeded) expect(invite.toPhone).toBe('')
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

  it('seeds a request already with the owner, with facts and the template summary over them (ADR 0111)', async () => {
    const card = await prisma.joinRequest.findFirst({ where: { status: 'WITH_OWNER' } })
    expect(card?.facts).toBeTruthy()
    expect(card?.facts).not.toHaveProperty('summarySource')
    expect(card?.summary).toBe(templateSummary(card!.facts as unknown as CardFacts))
  })

  it('closes the first Sunday at least six days out and Mon–Wed the week after', async () => {
    const days = (await prisma.closedDay.findMany({ orderBy: { date: 'asc' } })).map((d) => d.date)
    expect(days).toEqual(['2026-12-13', '2026-12-21', '2026-12-22', '2026-12-23'])
  })

  it('names the services as the epics do, and keeps only those active', async () => {
    const active = await prisma.service.findMany({ where: { active: true }, orderBy: { sortOrder: 'asc' } })
    expect(active.map((s) => s.id)).toEqual(['svc_gel', 'svc_polish', 'svc_pedicure', 'svc_fullset'])
    expect(active.find((s) => s.id === 'svc_fullset')?.durationMinutes).toBe(90)
  })

  it('puts the App Review account at depth 2, so it can never send an invite', async () => {
    const demo = await prisma.user.findUniqueOrThrow({ where: { id: 'persona_demo' } })
    expect(demo.depth).toBe(2)
    expect(canInvite({ status: demo.status, depth: demo.depth! })).toBe(false)
  })

  it('links Rae to her blocked Apple sub through an Account row', async () => {
    const account = await prisma.account.findUnique({
      where: { provider_providerAccountId: { provider: 'apple', providerAccountId: 'dev-apple-sub-rae' } },
    })
    expect(account?.userId).toBe('persona_removed')
    const rows = await prisma.blockedIdentity.findMany()
    expect(rows).toContainEqual(
      expect.objectContaining({ kind: 'apple', valueHmac: identityHmac('apple', 'dev-apple-sub-rae') }),
    )
  })

  it('seeds both threads with one unread message each way, and a note on Mia', async () => {
    for (const clientId of ['persona_l1', 'persona_l2']) {
      const msgs = await prisma.message.findMany({ where: { clientId, readAt: null } })
      expect(msgs.filter((m) => m.fromOwner)).toHaveLength(1)
      expect(msgs.filter((m) => !m.fromOwner)).toHaveLength(1)
    }
    expect(await prisma.clientNote.count({ where: { clientId: 'persona_l2' } })).toBeGreaterThan(0)
  })

  it('blocks Rae by her email and Apple sub, by HMAC, never in plaintext', async () => {
    const rows = await prisma.blockedIdentity.findMany()
    expect(rows).toContainEqual(
      expect.objectContaining({ id: 'blk_rae_email', kind: 'email', valueHmac: identityHmac('email', 'rae@example.com'), name: 'Rae' }),
    )
    expect(rows).toContainEqual(
      expect.objectContaining({ id: 'blk_rae_apple', kind: 'apple', valueHmac: identityHmac('apple', 'dev-apple-sub-rae'), name: 'Rae' }),
    )
    for (const r of rows) expect(r.valueHmac).toMatch(/^[0-9a-f]{64}$/)
    // Each alone keeps her out: a fresh Apple ID with her email, or her Apple ID with a new email.
    const blocked = rows.map(({ kind, valueHmac }) => ({ kind: kind as 'email', valueHmac }))
    expect(isBlocked(candidatesFor({ emails: ['rae@example.com'], apple: 'a-fresh-sub' }), blocked)).toBe(true)
    expect(isBlocked(candidatesFor({ emails: ['new@example.com'], apple: 'dev-apple-sub-rae' }), blocked)).toBe(true)
  })

  // Blocking covers the Apple sub and the email only (ADR 0110). A database
  // seeded before keeps an inert row; a re-seed removes it.
  it('writes no phone block row for Rae, and removes one an older seed left', async () => {
    await prisma.blockedIdentity.upsert({
      where: { id: 'blk_rae_phone' },
      create: { id: 'blk_rae_phone', kind: 'phone', valueHmac: 'f'.repeat(64), name: 'Rae' },
      update: {},
    })
    seed(NOW)
    expect(await prisma.blockedIdentity.findUnique({ where: { id: 'blk_rae_phone' } })).toBeNull()
    expect(await prisma.blockedIdentity.count({ where: { kind: 'phone', name: 'Rae' } })).toBe(0)
  }, 60_000)

  it('gives Yoyo a fake sandbox device, so owner pushes reach /dev/outbox', async () => {
    const devices = await prisma.deviceToken.findMany({ where: { userId: 'persona_owner' } })
    // arrayContaining: signing in as Yoyo in the Simulator registers a real
    // device too, and that must not fail the seed's own promise.
    expect(devices).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ token: 'dev-owner-device', platform: 'ios', apnsEnv: 'sandbox' }),
      ]),
    )
  })

  it('forgets the Notice rows that name seeded bookings, so their notices send again after a re-seed', async () => {
    const stale = [
      'booking-change:bk_kara_tomorrow:1',
      'owner-booking-moved:bk_kara_tomorrow:1',
      'booking-cancel:bk_kara_tomorrow',
      `reminder:bk_kara_tomorrow:${addDays(TODAY, 1)}`,
      'booking-confirm:bk_mia_last_week',
    ]
    const keep = [`test-keep:${process.pid}`, 'booking-cancel:bk_kara_tomorrow_not_seeded']
    await prisma.notice.createMany({ data: [...stale, ...keep].map((key) => ({ key, channel: 'record+push', status: 'sent' })) })
    try {
      seed(NOW)
      const left = (await prisma.notice.findMany({ where: { key: { in: [...stale, ...keep] } } })).map((n) => n.key)
      expect(left.sort()).toEqual([...keep].sort())
    } finally {
      await prisma.notice.deleteMany({ where: { key: { in: [...stale, ...keep] } } })
    }
  }, 60_000)

  // The seed deletes the personas' messages, record lines included, so a
  // decision notice that outlived it would be skipped as a duplicate and
  // re-approved Priya would get no welcome line (ADR 0110).
  it('forgets the decision notices of the seeded requests, so approving Priya again welcomes her again', async () => {
    const stale = ['request-approved:req_priya', 'request-declined:req_priya', 'request-declined:req_jamie']
    const keep = ['request-approved:req_not_seeded']
    await prisma.notice.deleteMany({ where: { key: { in: [...stale, ...keep] } } })
    await prisma.notice.createMany({ data: [...stale, ...keep].map((key) => ({ key, channel: 'record+push', status: 'sent' })) })
    try {
      seed(NOW)
      const left = (await prisma.notice.findMany({ where: { key: { in: [...stale, ...keep] } } })).map((n) => n.key)
      expect(left).toEqual(keep)
    } finally {
      await prisma.notice.deleteMany({ where: { key: { in: [...stale, ...keep] } } })
    }
  }, 60_000)

  // A client's report pushes Yoyo under `message-report:<message>:<reporter>`.
  // The seed deletes the personas' threads and their reports with them; a
  // notice that outlived them would skip the same report's push as a
  // duplicate after a re-seed (issue #163). A report by anyone else, whose
  // report row the seed keeps, keeps its notice, so a repeat never re-pushes.
  it("forgets the personas' report notices, so reporting the same message pushes Yoyo again", async () => {
    const stale = [
      'message-report:msg_kara_2:persona_l1',
      'message-report:msg_mia_1:persona_l2',
      'message-report:cmtesterkaramessage0001:persona_l1',
      'message-report:msg_demo_1:persona_demo',
    ]
    const keep = [
      `message-report:msg_tester_1:tester_${process.pid}`,
      `message-report:msg_kara_2:persona_l1_not_seeded`,
      `test-keep-report:${process.pid}:persona_l1`,
    ]
    await prisma.notice.deleteMany({ where: { key: { in: [...stale, ...keep] } } })
    await prisma.notice.createMany({ data: [...stale, ...keep].map((key) => ({ key, channel: 'push', status: 'sent' })) })
    try {
      seed(NOW)
      const left = (await prisma.notice.findMany({ where: { key: { in: [...stale, ...keep] } } })).map((n) => n.key)
      expect(left.sort()).toEqual([...keep].sort())
    } finally {
      await prisma.notice.deleteMany({ where: { key: { in: [...stale, ...keep] } } })
    }
  }, 60_000)

  // Rate-limit windows outlive a seed otherwise, so a few `ios-test.sh ui`
  // runs in a row would hit a limit (PR #123 review).
  it('clears every rate-limit window, so a re-seed starts every limit from zero', async () => {
    await prisma.rateLimit.createMany({
      data: [
        { key: 'invites:create:user:persona_l1', windowStart: new Date(), count: 10 },
        { key: 'join-request:ip:127.0.0.1', windowStart: new Date(), count: 20 },
      ],
      skipDuplicates: true,
    })
    expect(await prisma.rateLimit.count()).toBeGreaterThan(0)
    seed(NOW)
    expect(await prisma.rateLimit.count()).toBe(0)
  }, 60_000)

  it('is idempotent: a second run leaves every count unchanged', async () => {
    const before = await counts()
    seed(NOW)
    expect(await counts()).toEqual(before)
  }, 60_000)

  it('unblocks every seeded identity but Rae’s on re-seed', async () => {
    const miaEmail = { kind: 'email' as const, valueHmac: identityHmac('email', 'mia@example.com') }
    await prisma.blockedIdentity.create({ data: { ...miaEmail, name: 'Mia Chen' } })
    seed(NOW)
    const blocked = (await prisma.blockedIdentity.findMany()).map(({ kind, valueHmac }) => ({
      kind: kind as 'email',
      valueHmac,
    }))
    expect(isBlocked([miaEmail], blocked)).toBe(false)
    expect(isBlocked([{ kind: 'email', valueHmac: identityHmac('email', 'rae@example.com') }], blocked)).toBe(true)
  }, 60_000)

  it('turns off a service a tester added, so the menu is the seeded one', async () => {
    await prisma.service.create({
      data: { id: 'test_extra_service', name: 'Extra', priceCents: 100, durationMinutes: 30, sortOrder: 9 },
    })
    try {
      seed(NOW)
      const extra = await prisma.service.findUniqueOrThrow({ where: { id: 'test_extra_service' } })
      expect(extra.active).toBe(false)
    } finally {
      await prisma.service.delete({ where: { id: 'test_extra_service' } })
    }
  }, 60_000)

  it('refuses, naming the booking and date, when someone else holds a day the seed needs', async () => {
    const tomorrow = addDays(TODAY, 1)
    await prisma.booking.deleteMany({ where: { id: 'bk_kara_tomorrow' } })
    await prisma.user.create({ data: { id: 'test_other_client', name: 'Other', status: 'ACTIVE' } })
    await prisma.booking.create({
      data: {
        id: 'test_other_booking',
        clientId: 'test_other_client',
        serviceId: 'svc_gel',
        date: tomorrow,
        startMinute: 540,
        dayHold: tomorrow,
        serviceName: 'Gel manicure',
        durationMinutes: 60,
        priceCents: 4500,
      },
    })
    try {
      expect(() => seed(NOW)).toThrow(new RegExp(`test_other_booking.*${tomorrow}|${tomorrow}.*test_other_booking`))
    } finally {
      await prisma.booking.delete({ where: { id: 'test_other_booking' } })
      await prisma.user.delete({ where: { id: 'test_other_client' } })
      seed(NOW)
    }
  }, 60_000)

  it('follows the dev clock: a month later Kara’s visit is the new tomorrow, with the same counts', async () => {
    const before = await counts()
    seed(NEXT_MONTH)
    expect(await counts()).toEqual(before)
    const kara = await prisma.booking.findFirst({ where: { clientId: 'persona_l1', status: 'BOOKED' } })
    expect(kara?.date).toBe('2027-01-07')
  }, 60_000)

  // <+3> and <+5> are the open days later stories book and query (S9.1–S9.6),
  // whatever weekday the developer seeds on.
  it.each([
    ['a Thursday', '2026-12-03T10:00:00-05:00', '2026-12-03'],
    ['a Tuesday', '2026-12-08T10:00:00-05:00', '2026-12-08'],
  ])('leaves <+3> and <+5> open when seeded on %s', async (_, devNow, today) => {
    seed(devNow)
    const closed = new Set((await prisma.closedDay.findMany()).map((d) => d.date))
    const held = new Set((await prisma.booking.findMany()).map((b) => b.dayHold).filter(Boolean))
    for (const n of [3, 5]) {
      const date = addDays(today, n)
      expect(closed.has(date), `${date} closed`).toBe(false)
      expect(held.has(date), `${date} held`).toBe(false)
    }
    // Everything closed is still inside the 28-day booking window.
    for (const date of closed) expect(date <= addDays(today, 28)).toBe(true)
  }, 60_000)
})
