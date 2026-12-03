/**
 * Account deletion against the local Docker Postgres (`pnpm test:db`): the
 * real transaction, the real unique dayHold index, the real block list and
 * the fake Apple revoke provider.
 *
 * Shared database: this file makes its own users (ids and phones per run),
 * books only a free day in the window and far-past days nobody holds, and
 * deletes what it made. Needs `pnpm db:seed` (services, settings, the owner).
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
const { now } = await import('@/lib/clock')
const { getSettings } = await import('@/lib/settings')
const { todayInStudio } = await import('@/lib/studioTime')
const { addDays, holdState } = await import('@/lib/booking')
const { createBooking } = await import('@/lib/bookingService')
const { candidatesFor } = await import('@/lib/blocklist')
const { authenticate, hashToken } = await import('@/lib/apiAuth')
const { signInWithIdentity } = await import('@/lib/signIn')
const { claimVerifiedPhone } = await import('@/lib/accountLink')
const { deleteAccount } = await import('./deletion')

const RUN = `dbtest-del-${process.pid}-${Date.now()}`
const inviter = `${RUN}-inviter`
const kara = `${RUN}-kara`
const mia = `${RUN}-mia`
const other = `${RUN}-other`
const requester = `${RUN}-requester`
const racer = `${RUN}-racer`
const users = [inviter, kara, mia, other, requester, racer]
// Per-run numbers in the 555 fiction range, so nothing real is texted and runs don't collide.
const stamp = String(Date.now()).slice(-6)
const karaPhone = `+1555${stamp}1`
const requesterPhone = `+1555${stamp}2`
const appleSub = `${RUN}-apple-sub`
const karaToken = `${RUN}-session-token`

let freeDay = ''
const createdUsers: string[] = []

async function cleanup() {
  const bookings = await prisma.booking.findMany({ where: { clientId: { in: users } }, select: { id: true } })
  await prisma.notice.deleteMany({
    where: {
      OR: [
        ...bookings.flatMap((b) => [{ key: { endsWith: `:${b.id}` } }, { key: { contains: `:${b.id}:` } }]),
        ...users.map((u) => ({ key: `apple-revoke:${u}` })),
      ],
    },
  })
  await prisma.booking.deleteMany({ where: { clientId: { in: users } } })
  const entries = candidatesFor({ phone: karaPhone })
  await prisma.blockedIdentity.deleteMany({ where: { OR: entries.map(({ kind, valueHmac }) => ({ kind, valueHmac })) } })
  await prisma.user.deleteMany({ where: { id: { in: createdUsers } } })
  await prisma.user.deleteMany({ where: { id: { in: [mia, other, requester, racer] } } })
  await prisma.user.deleteMany({ where: { id: kara } })
  await prisma.user.deleteMany({ where: { id: inviter } })
}

beforeAll(async () => {
  assertLocalDatabase(process.env.DATABASE_URL)
  const settings = await getSettings()
  const today = todayInStudio(now(), settings.timezone)
  const window = Array.from({ length: settings.bookingWindowDays }, (_, i) => addDays(today, settings.bookingWindowDays - i))
  const [closed, held] = await Promise.all([
    prisma.closedDay.findMany({ where: { date: { in: window } }, select: { date: true } }),
    prisma.booking.findMany({ where: { dayHold: { in: window } }, select: { dayHold: true } }),
  ])
  const taken = new Set([...closed.map((c) => c.date), ...held.map((b) => b.dayHold)])
  freeDay = window.find((d) => !taken.has(d)) ?? ''
  if (!freeDay) throw new Error('no free day in the window')

  const admitted = { status: 'ACTIVE' as const, termsVersion: settings.termsVersion, termsAcceptedAt: new Date(), admittedAt: new Date() }
  await prisma.user.create({ data: { id: inviter, name: 'DB Inviter', depth: 1, joinedVia: 'INVITE', ...admitted } })
  await prisma.user.create({
    data: {
      id: kara,
      name: 'DB Kara',
      phone: karaPhone,
      phoneVerifiedAt: new Date(),
      email: `${RUN}@example.com`,
      depth: 1,
      joinedVia: 'INVITE',
      invitedById: inviter,
      ...admitted,
      accounts: { create: { provider: 'apple', providerAccountId: appleSub, email: `${RUN}@privaterelay.example.com` } },
      sessions: { create: { tokenHash: hashToken(karaToken), expires: new Date(Date.now() + 86_400_000) } },
      deviceTokens: { create: { token: `${RUN}-device` } },
      messages: { create: [{ fromOwner: false, body: 'See you Thursday!' }, { fromOwner: true, body: 'Yes see you!' }] },
      notes: { create: { body: 'Likes almond shape.' } },
    },
  })
  await prisma.user.create({ data: { id: mia, name: 'DB Mia', depth: 2, joinedVia: 'INVITE', invitedById: kara, ...admitted } })
  await prisma.user.create({ data: { id: other, name: 'DB Other', depth: 1, joinedVia: 'INVITE', ...admitted } })
  await prisma.user.create({ data: { id: racer, name: 'DB Racer', depth: 1, joinedVia: 'INVITE', ...admitted } })
  // A requester who named Kara, and whom Kara vouched for with a note.
  await prisma.user.create({
    data: {
      id: requester,
      name: 'DB Requester',
      phone: requesterPhone,
      phoneVerifiedAt: new Date(),
      termsVersion: settings.termsVersion,
      joinRequest: {
        create: {
          nameGiven: 'DB Requester',
          phraseOk: true,
          deadlineAt: new Date(Date.now() + 86_400_000),
          confirmations: { create: { namedAs: 'DB Kara', memberId: kara, answer: 'YES', note: 'My cousin.', respondedAt: new Date() } },
        },
      },
    },
  })
  // As if Kara's number had once been blocked (a removal, then a new account):
  // deletion must leave it alone.
  await prisma.blockedIdentity.createMany({ data: candidatesFor({ phone: karaPhone }).map((e) => ({ ...e, name: 'DB Kara' })) })
})

afterAll(async () => {
  await cleanup()
  await prisma.$disconnect()
})

describe('deleteAccount (Postgres)', () => {
  it('leaves a nameless tombstone, frees the upcoming day, keeps past visits, the tree and the block list', async () => {
    const settings = await getSettings()
    const booked = await createBooking(kara, { serviceId: 'svc_gel', date: freeDay, startMinute: settings.dayStartMinute })
    if (!booked.ok) throw new Error(`setup booking failed: ${booked.error}`)
    const pastDay = addDays(todayInStudio(now(), settings.timezone), -500)
    const past = await prisma.booking.create({
      data: {
        clientId: kara,
        serviceId: 'svc_gel',
        date: pastDay,
        startMinute: 600,
        serviceName: 'Gel manicure',
        durationMinutes: 60,
        priceCents: 4500,
        paidAt: new Date(),
        ...holdState('COMPLETED', pastDay, { demo: false }),
      },
    })
    const [inviterBefore, miaBefore] = await Promise.all([
      prisma.user.findUniqueOrThrow({ where: { id: inviter } }),
      prisma.user.findUniqueOrThrow({ where: { id: mia } }),
    ])
    const signedIn = () => authenticate(new Request('http://localhost/api/v1/me', { headers: { authorization: `Bearer ${karaToken}` } }))
    expect(await signedIn()).not.toBeNull()

    const result = await deleteAccount(kara, now(), { appleAuthorizationCode: 'c-123' })
    expect(result).toEqual({ ok: true, cancelled: [{ id: booked.booking.id, date: freeDay }], appleRevoke: 'revoked' })

    const tomb = await prisma.user.findUniqueOrThrow({ where: { id: kara } })
    expect(tomb).toMatchObject({
      status: 'DELETED',
      name: null,
      email: null,
      phone: null,
      phoneVerifiedAt: null,
      depth: 1,
      invitedById: inviter,
    })
    const counts = await Promise.all([
      prisma.account.count({ where: { userId: kara } }),
      prisma.session.count({ where: { userId: kara } }),
      prisma.deviceToken.count({ where: { userId: kara } }),
      prisma.message.count({ where: { clientId: kara } }),
      prisma.clientNote.count({ where: { clientId: kara } }),
    ])
    expect(counts).toEqual([0, 0, 0, 0, 0])
    expect(await signedIn()).toBeNull()

    // The upcoming visit: cancelled by SYSTEM, its day free for someone else.
    expect(await prisma.booking.findUniqueOrThrow({ where: { id: booked.booking.id } })).toMatchObject({
      status: 'CANCELLED',
      cancelledBy: 'SYSTEM',
      dayHold: null,
    })
    expect(await createBooking(other, { serviceId: 'svc_gel', date: freeDay, startMinute: settings.dayStartMinute })).toMatchObject({
      ok: true,
    })
    // The past visit stays in Yoyo's payments log, pointing at the tombstone.
    expect(await prisma.booking.findUniqueOrThrow({ where: { id: past.id } })).toMatchObject({ clientId: kara, status: 'COMPLETED' })

    expect(await prisma.user.findUniqueOrThrow({ where: { id: mia } })).toEqual(miaBefore)
    expect(await prisma.user.findUniqueOrThrow({ where: { id: inviter } })).toEqual(inviterBefore)

    const blocks = candidatesFor({ phone: karaPhone })
    expect(await prisma.blockedIdentity.count({ where: { OR: blocks.map(({ kind, valueHmac }) => ({ kind, valueHmac })) } })).toBe(1)

    // Her vouch stays an answer, without her words.
    const vouch = await prisma.joinConfirmation.findFirstOrThrow({ where: { memberId: kara } })
    expect(vouch).toMatchObject({ answer: 'YES', note: null })

    expect(await prisma.notice.findUnique({ where: { key: `apple-revoke:${kara}` } })).toMatchObject({ status: 'sent', channel: 'apple' })
    expect(await prisma.notice.findUnique({ where: { key: `owner-booking-cancelled:${booked.booking.id}` } })).not.toBeNull()
  })

  it('a later sign-in with her Apple sub is a new, pending person (ADR 0040)', async () => {
    const result = await signInWithIdentity({ provider: 'apple', sub: appleSub })
    expect(result.kind).toBe('user')
    const userId = (result as { userId: string }).userId
    createdUsers.push(userId)
    expect(userId).not.toBe(kara)
    expect(await prisma.user.findUniqueOrThrow({ where: { id: userId } })).toMatchObject({ status: 'PENDING', phone: null })
  })

  it('a block on her number outlives the deletion: a newcomer verifying it gets the removed outcome (ADR 0039)', async () => {
    const newcomer = await prisma.user.create({ data: { status: 'PENDING' }, select: { id: true } })
    createdUsers.push(newcomer.id)

    expect(await claimVerifiedPhone({ userId: newcomer.id, phone: karaPhone, name: 'New Person', now: now(), ownerPhone: null })).toEqual({
      kind: 'removed',
      userId: newcomer.id,
    })
  })

  it('deleting again finds nothing to delete', async () => {
    expect(await deleteAccount(kara, now())).toMatchObject({ ok: false, status: 404, error: 'not_found' })
  })

  it('a pending requester takes their join request with them', async () => {
    const request = await prisma.joinRequest.findUniqueOrThrow({ where: { requesterId: requester } })

    expect(await deleteAccount(requester, now())).toMatchObject({ ok: true, appleRevoke: 'not_apple' })

    expect(await prisma.joinRequest.findUnique({ where: { id: request.id } })).toBeNull()
    expect(await prisma.joinConfirmation.count({ where: { requestId: request.id } })).toBe(0)
    expect(await prisma.user.findUniqueOrThrow({ where: { id: requester } })).toMatchObject({ status: 'DELETED', phone: null, name: null })
  })

  it('an unblocked old number is free: whoever verifies it next is a new person, never linked to the tombstone', async () => {
    const newcomer = await prisma.user.create({ data: { status: 'PENDING' }, select: { id: true } })
    createdUsers.push(newcomer.id)

    expect(await claimVerifiedPhone({ userId: newcomer.id, phone: requesterPhone, name: 'New Person', now: now(), ownerPhone: null })).toEqual({
      kind: 'verified',
      userId: newcomer.id,
    })
  })

  it('refuses the owner and changes nothing', async () => {
    const owner = await prisma.user.findFirstOrThrow({ where: { role: 'OWNER' } })
    expect(await deleteAccount(owner.id, now())).toMatchObject({ ok: false, status: 400, error: 'owner_cannot_delete' })
    expect(await prisma.user.findUniqueOrThrow({ where: { id: owner.id } })).toEqual(owner)
  })

  it('two deletions at once: one deletes, the other finds nothing', async () => {
    const results = await Promise.all([deleteAccount(racer, now()), deleteAccount(racer, now())])
    expect(results.filter((r) => r.ok)).toHaveLength(1)
    expect(results.filter((r) => !r.ok)).toEqual([expect.objectContaining({ error: 'not_found' })])
  })
})
