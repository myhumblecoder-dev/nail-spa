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
const { bootstrapOwner } = await import('@/lib/ownerBootstrap')
const { deleteAccount, revokeAppleTokens, TOMBSTONE } = await import('./deletion')
const { MAX_ATTEMPTS, retryable } = await import('./notices')
const { renameAccount } = await import('./account')
const { postClientMessage } = await import('./messages')
const { registerDeviceToken } = await import('./devices')
const { answerConfirmation, submitJoinRequest } = await import('./joinRequests')

const RUN = `dbtest-del-${process.pid}-${Date.now()}`
const inviter = `${RUN}-inviter`
const kara = `${RUN}-kara`
const mia = `${RUN}-mia`
const other = `${RUN}-other`
const requester = `${RUN}-requester`
const racer = `${RUN}-racer`
const switcher = `${RUN}-switcher`
const users = [inviter, kara, mia, other, requester, racer, switcher]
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
  const entries = candidatesFor({ emails: [`${RUN}@example.com`] })
  await prisma.blockedIdentity.deleteMany({ where: { OR: entries.map(({ kind, valueHmac }) => ({ kind, valueHmac })) } })
  await prisma.user.deleteMany({ where: { id: { in: createdUsers } } })
  await prisma.user.deleteMany({ where: { id: { in: [mia, other, requester, racer, switcher] } } })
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
  // Signed up with one Apple ID; her phone is on another by the time she deletes (#175).
  await prisma.user.create({
    data: {
      id: switcher,
      name: 'DB Switcher',
      depth: 1,
      joinedVia: 'INVITE',
      ...admitted,
      accounts: { create: { provider: 'apple', providerAccountId: `${RUN}-switcher-sub` } },
    },
  })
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
  // As if Kara's email had once been blocked (a removal, then a new account):
  // deletion must leave it alone.
  await prisma.blockedIdentity.createMany({ data: candidatesFor({ emails: [`${RUN}@example.com`] }).map((e) => ({ ...e, name: 'DB Kara' })) })
  // The invite Kara joined with (bound to her number), and one another member
  // sent to the same number that was never used.
  const week = new Date(Date.now() + 7 * 86_400_000)
  await prisma.invite.create({
    data: { id: `${RUN}-inv-used`, codeHash: `${RUN}-used`, inviterId: inviter, inviteeName: 'Kara', toPhone: karaPhone, expiresAt: week, usedAt: new Date(), usedById: kara },
  })
  await prisma.invite.create({
    data: { id: `${RUN}-inv-open`, codeHash: `${RUN}-open`, inviterId: other, inviteeName: 'K', toPhone: karaPhone, expiresAt: week },
  })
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

    const result = await deleteAccount(kara, now())
    expect(result).toEqual({ ok: true, cancelled: [{ id: booked.booking.id, date: freeDay }], appleRevokeDue: true, appleSub })
    // The route runs this in after(), once the answer is sent.
    expect(await revokeAppleTokens(kara, now(), 'c-123', appleSub)).toBe('revoked')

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

    const blocks = candidatesFor({ emails: [`${RUN}@example.com`] })
    expect(await prisma.blockedIdentity.count({ where: { OR: blocks.map(({ kind, valueHmac }) => ({ kind, valueHmac })) } })).toBe(1)

    // Her vouch stays an answer, without her words.
    const vouch = await prisma.joinConfirmation.findFirstOrThrow({ where: { memberId: kara } })
    expect(vouch).toMatchObject({ answer: 'YES', note: null })

    // The invite she redeemed no longer holds her number or points at her, but stays used.
    expect(await prisma.invite.findUniqueOrThrow({ where: { id: `${RUN}-inv-used` } })).toMatchObject({
      toPhone: '',
      usedById: null,
      usedAt: expect.any(Date),
      inviteeName: 'Kara',
    })
    expect(await prisma.invite.findMany({ where: { OR: [{ usedById: kara }, { toPhone: karaPhone, usedAt: { not: null } }] } })).toEqual([])
    // Another member's unused invite to that number is the inviter's record: untouched, it expires.
    expect(await prisma.invite.findUniqueOrThrow({ where: { id: `${RUN}-inv-open` } })).toMatchObject({ toPhone: karaPhone, usedAt: null })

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

  it('deleting again finds nothing to delete', async () => {
    expect(await deleteAccount(kara, now())).toMatchObject({ ok: false, status: 404, error: 'not_found' })
  })

  it('a pending requester takes their join request with them', async () => {
    const request = await prisma.joinRequest.findUniqueOrThrow({ where: { requesterId: requester } })

    expect(await deleteAccount(requester, now())).toMatchObject({ ok: true, appleRevokeDue: false })

    expect(await prisma.joinRequest.findUnique({ where: { id: request.id } })).toBeNull()
    expect(await prisma.joinConfirmation.count({ where: { requestId: request.id } })).toBe(0)
    expect(await prisma.user.findUniqueOrThrow({ where: { id: requester } })).toMatchObject({ status: 'DELETED', phone: null, name: null })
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

  // Deletion takes only the user's row lock now (ADR 0110); the bootstrap
  // locks the same row before it promotes. Whichever commits first, the
  // other must see it: never a DELETED owner, never a deleted owner's data.
  it('a deletion racing an owner bootstrap of the same user: owner and kept, or deleted and not owner', async () => {
    const seeded = (await prisma.user.findMany({ where: { role: 'OWNER' }, select: { id: true } })).map((o) => o.id)
    await prisma.user.updateMany({ where: { id: { in: seeded } }, data: { role: 'CLIENT' } })
    const failures: string[] = []
    try {
      for (let round = 0; round < 12; round++) {
        const { id } = await prisma.user.create({ data: { status: 'PENDING', name: 'Racing Yoyo' }, select: { id: true } })
        createdUsers.push(id)
        const [deleted, promoted] = await Promise.all([deleteAccount(id, now()), bootstrapOwner(id, now())])
        const row = await prisma.user.findUniqueOrThrow({ where: { id } })
        const ownerKept = promoted && !deleted.ok && row.role === 'OWNER' && row.status === 'ACTIVE' && row.name === 'Racing Yoyo'
        const deletedOnly = !promoted && deleted.ok && row.role === 'CLIENT' && row.status === 'DELETED'
        if (!ownerKept && !deletedOnly) {
          failures.push(`round ${round}: promoted=${promoted} deleted=${JSON.stringify(deleted)} row=${row.role}/${row.status}`)
        }
        await prisma.user.update({ where: { id }, data: { role: 'CLIENT' } })
      }
    } finally {
      await prisma.user.updateMany({ where: { id: { in: seeded } }, data: { role: 'OWNER' } })
    }
    expect(failures).toEqual([])
  })

  it('a failed Apple revoke stays failed in the ledger but is never offered for retry: the code is single-use', async () => {
    expect(await revokeAppleTokens(racer, now(), 'fail', `${RUN}-racer-sub`)).toBe('failed')
    const row = await prisma.notice.findUniqueOrThrow({ where: { key: `apple-revoke:${racer}` } })
    expect(row).toMatchObject({ status: 'failed', lastError: 'token_invalid_grant' })
    expect((await retryable()).map((n) => n.key)).not.toContain(`apple-revoke:${racer}`)
  })

  it("a code from another Apple ID revokes nothing and is recorded as sub_mismatch, spent; she is deleted all the same (#175)", async () => {
    const deleted = await deleteAccount(switcher, now())
    expect(deleted).toMatchObject({ ok: true, appleRevokeDue: true, appleSub: `${RUN}-switcher-sub` })
    if (!deleted.ok || !deleted.appleSub) throw new Error('expected an Apple deletion')

    // The fake reads this code as one Apple issued to a different Apple ID.
    expect(await revokeAppleTokens(switcher, now(), 'other-apple-id', deleted.appleSub)).toBe('failed')

    const row = await prisma.notice.findUniqueOrThrow({ where: { key: `apple-revoke:${switcher}` } })
    expect(row).toMatchObject({ channel: 'apple', status: 'failed', lastError: 'sub_mismatch', attempts: MAX_ATTEMPTS, sentAt: null })
    expect((await retryable()).map((n) => n.key)).not.toContain(`apple-revoke:${switcher}`)
    expect(await prisma.user.findUniqueOrThrow({ where: { id: switcher } })).toMatchObject({ status: 'DELETED', name: null })
    expect(await prisma.account.count({ where: { userId: switcher } })).toBe(0)
  })
})

// A write that runs while a deletion holds the user's row must not leave
// anything on the tombstone. Inserts only take a KEY SHARE lock on the user
// (the foreign key), which a deletion's FOR NO KEY UPDATE does not block, so
// each of these writes must check the user is still there under a lock that
// does. The deletion is simulated with the same lock and wipes as
// deleteAccount, held open until the racing write has had its chance.
describe('writes racing a deletion (Postgres, review of PR #132)', () => {
  const R = (name: string) => `${RUN}-race-${name}`
  const raceUsers = ['msg', 'dev', 'name', 'vouch', 'door', 'asker'].map(R)
  let settingsVersion = 1

  beforeAll(async () => {
    const settings = await getSettings()
    settingsVersion = settings.termsVersion
    const admitted = { status: 'ACTIVE' as const, termsVersion: settingsVersion, termsAcceptedAt: new Date(), admittedAt: new Date(), depth: 1, joinedVia: 'INVITE' as const }
    for (const id of [R('msg'), R('dev'), R('name'), R('vouch')]) {
      await prisma.user.create({ data: { id, name: `Race ${id.slice(-5)}`, ...admitted } })
    }
    await prisma.user.create({
      data: { id: R('door'), name: 'Race Door', phone: `+1555${stamp}3`, phoneVerifiedAt: new Date(), termsVersion: settingsVersion },
    })
    // Someone who named the vouching member, still waiting on the answer.
    await prisma.user.create({
      data: {
        id: R('asker'),
        name: 'Race Asker',
        joinRequest: {
          create: {
            nameGiven: 'Race Asker',
            phraseOk: true,
            deadlineAt: new Date(Date.now() + 86_400_000),
            confirmations: { create: { id: R('conf'), namedAs: 'Race Vouch', memberId: R('vouch') } },
          },
        },
      },
    })
  })

  afterAll(async () => {
    await prisma.deviceToken.deleteMany({ where: { token: R('device') } })
    const leaked = await prisma.message.findMany({ where: { clientId: { in: raceUsers } }, select: { id: true } })
    await prisma.notice.deleteMany({ where: { key: { in: leaked.map((m) => `message:${m.id}`) } } })
    await prisma.notice.deleteMany({ where: { key: { in: raceUsers.map((u) => `apple-revoke:${u}`) } } })
    await prisma.user.deleteMany({ where: { id: { in: raceUsers } } })
  })

  async function whileDeleting<T>(userId: string, write: () => Promise<T>): Promise<T> {
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    let locked!: () => void
    const holding = new Promise<void>((r) => (locked = r))
    const deletion = prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR NO KEY UPDATE`
        await tx.message.deleteMany({ where: { clientId: userId } })
        await tx.deviceToken.deleteMany({ where: { userId } })
        await tx.joinRequest.deleteMany({ where: { requesterId: userId } })
        await tx.joinConfirmation.updateMany({ where: { memberId: userId, note: { not: null } }, data: { note: null } })
        await tx.user.update({ where: { id: userId }, data: TOMBSTONE })
        locked()
        await gate
      },
      { timeout: 20_000 }
    )
    await holding
    const racing = write()
    // Long enough for an unguarded write to commit before the deletion does.
    await new Promise((r) => setTimeout(r, 400))
    release()
    await deletion
    return racing
  }

  it('a message posted during the deletion is refused and leaves nothing', async () => {
    const result = await whileDeleting(R('msg'), () => postClientMessage({ id: R('msg'), name: 'Race' }, 'hello?'))
    expect(result).toBeNull()
    expect(await prisma.message.count({ where: { clientId: R('msg') } })).toBe(0)
  })

  it('a device registered during the deletion is refused and leaves nothing', async () => {
    const result = await whileDeleting(R('dev'), () => registerDeviceToken(R('dev'), R('device'), 'sandbox'))
    expect(result).toBeNull()
    expect(await prisma.deviceToken.count({ where: { userId: R('dev') } })).toBe(0)
  })

  it('a rename during the deletion writes nothing onto the tombstone', async () => {
    const result = await whileDeleting(R('name'), () => renameAccount(R('name'), 'Back Again'))
    expect(result).toBeNull()
    expect(await prisma.user.findUniqueOrThrow({ where: { id: R('name') } })).toMatchObject({ status: 'DELETED', name: null })
  })

  it('a vouch answer during the deletion is refused: no note outlives the member', async () => {
    const result = await whileDeleting(R('vouch'), () => answerConfirmation(R('vouch'), R('conf'), { answer: 'YES', note: 'My sister.' }, now()))
    expect(result).toMatchObject({ ok: false, status: 404 })
    expect(await prisma.joinConfirmation.findUniqueOrThrow({ where: { id: R('conf') } })).toMatchObject({ answer: null, note: null })
  })

  it('a join request sent during the deletion is not stored', async () => {
    const settings = await getSettings()
    const door = await prisma.user.findUniqueOrThrow({ where: { id: R('door') } })
    const body = { phrase: settings.secretPhrase, name: 'Race Door', knownMembers: ['Race Vouch', 'Nobody Here'] as [string, string] }
    const result = await whileDeleting(R('door'), () => submitJoinRequest(door, body, now(), '203.0.113.77'))
    expect(result).toEqual({ stage: 'removed', asks: [] })
    expect(await prisma.joinRequest.count({ where: { requesterId: R('door') } })).toBe(0)
  })
})
