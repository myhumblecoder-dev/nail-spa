/**
 * The phone step's writes against the local Docker Postgres (`pnpm test:db`):
 * linking moves rows and re-issues a session, owner bootstrap must happen
 * exactly once under concurrency, and a blocked number removes the caller
 * without storing it. Proven on a real database because the unique phone, the
 * advisory lock and the cascades are what make it safe.
 *
 * The database is shared with whatever else is running, so every row this
 * file creates carries a per-run prefix or random number and is removed at
 * the end. The bootstrap test demotes the seeded owner for its duration and
 * puts her back; it counts owners across the whole database, so it relies on
 * `pnpm test:db` holding its run lock (vitest.db.setup.ts, issue #105).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomInt } from 'node:crypto'
import { config } from 'dotenv'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
config({ path: join(root, '.env.local'), quiet: true })
config({ path: join(root, '.env'), quiet: true })

const { prisma } = await import('@/lib/db')
const { assertLocalDatabase } = await import('@/lib/localDbGuard')
const { identityHmac } = await import('@/lib/blocklist')
const { hashToken } = await import('@/lib/apiAuth')
const { claimVerifiedPhone } = await import('@/lib/accountLink')
const { list: outbox } = await import('@/lib/outbox')

const RUN = `dbtest-link-${process.pid}-${Date.now()}`
const NOW = new Date('2026-12-01T15:00:00Z')
const RACERS = 8

// Fictional 555 numbers no seed row uses (the seed's are 555-555-01xx).
const used = new Set<string>()
function freshPhone() {
  for (;;) {
    const phone = `+1555${String(randomInt(2_000_000, 9_999_999))}`
    if (!used.has(phone)) {
      used.add(phone)
      return phone
    }
  }
}

const userIds: string[] = []
const noticeKeys: string[] = []
async function makeUser(data: Parameters<typeof prisma.user.create>[0]['data']) {
  const user = await prisma.user.create({ data: { name: RUN, ...data }, select: { id: true } })
  userIds.push(user.id)
  return user.id
}

beforeAll(() => {
  assertLocalDatabase(process.env.DATABASE_URL)
})
afterAll(async () => {
  await prisma.user.deleteMany({ where: { OR: [{ id: { in: userIds } }, { name: RUN }] } })
  await prisma.blockedIdentity.deleteMany({ where: { name: RUN } })
  await prisma.notice.deleteMany({ where: { key: { in: noticeKeys } } })
  await prisma.$disconnect()
})

describe('claimVerifiedPhone (database)', () => {
  it('sets phone, phoneVerifiedAt and name on a free number', async () => {
    const id = await makeUser({ status: 'PENDING' })
    const phone = freshPhone()

    await expect(claimVerifiedPhone({ userId: id, phone, name: 'Nina Park', now: NOW, ownerPhone: null })).resolves.toEqual({
      kind: 'verified',
      userId: id,
    })
    const user = await prisma.user.findUniqueOrThrow({ where: { id } })
    expect(user).toMatchObject({ phone, phoneVerifiedAt: NOW, name: 'Nina Park', status: 'PENDING', role: 'CLIENT' })
  })

  it("moves an empty user's sign-ins onto the member, deletes it and re-issues the session", async () => {
    const phone = freshPhone()
    const member = await makeUser({ status: 'ACTIVE', phone, phoneVerifiedAt: new Date('2026-01-01T00:00:00Z'), depth: 1, joinedVia: 'INVITE' })
    const empty = await makeUser({
      status: 'PENDING',
      accounts: { create: { provider: 'google', providerAccountId: `${RUN}-google` } },
      deviceTokens: { create: { token: `${RUN}-device`, apnsEnv: 'sandbox' } },
      sessions: { create: { tokenHash: hashToken(`${RUN}-old-token`), expires: new Date('2027-01-01T00:00:00Z') } },
    })
    // The link texts the member about the new sign-in; afterAll removes its Notice.
    noticeKeys.push(`sign-in-added:${empty}`)

    const result = await claimVerifiedPhone({ userId: empty, phone, name: 'Someone Else', now: NOW, ownerPhone: null })
    expect(result).toMatchObject({ kind: 'linked', userId: member })
    if (result.kind !== 'linked') throw new Error('not linked')

    expect(await prisma.user.findUnique({ where: { id: empty } })).toBeNull()
    const account = await prisma.account.findUniqueOrThrow({
      where: { provider_providerAccountId: { provider: 'google', providerAccountId: `${RUN}-google` } },
    })
    expect(account.userId).toBe(member)
    // The new device registers again under the new session; until then the
    // member's own devices are the only ones that hear about the new sign-in.
    expect(await prisma.deviceToken.findUnique({ where: { token: `${RUN}-device` } })).toBeNull()
    // The old session died with the empty user; the new one is the member's.
    expect(await prisma.session.findUnique({ where: { tokenHash: hashToken(`${RUN}-old-token`) } })).toBeNull()
    const session = await prisma.session.findUniqueOrThrow({ where: { tokenHash: hashToken(result.token) } })
    expect(session.userId).toBe(member)
    expect(session.expires).toEqual(result.expires)
    // The member keeps their own name; the fresh code re-proves the number.
    const after = await prisma.user.findUniqueOrThrow({ where: { id: member } })
    expect(after).toMatchObject({ name: RUN, phone, phoneVerifiedAt: NOW, status: 'ACTIVE' })
  })

  it('texts the number about every new sign-in, once per link', async () => {
    const phone = freshPhone()
    const member = await makeUser({ status: 'ACTIVE', phone, phoneVerifiedAt: NOW, depth: 1, joinedVia: 'INVITE' })
    const empty = await makeUser({ status: 'PENDING' })
    noticeKeys.push(`sign-in-added:${empty}`)

    await claimVerifiedPhone({ userId: empty, phone, name: 'X', now: NOW, ownerPhone: null })

    const texts = outbox({ to: phone }).filter((e) => e.kind === 'sms')
    expect(texts).toHaveLength(1)
    expect(texts[0].body).toMatch(/: a new sign-in was added to your .+ account\. If this wasn't you, message /)
    expect(texts[0].key).toBe(`sign-in-added:${empty}`)
    expect(await prisma.notice.findUnique({ where: { key: `sign-in-added:${empty}` } })).toMatchObject({ status: 'sent' })
    expect(member).toBeTruthy()
  })

  it("also pushes to the owner's existing devices when the link is to her", async () => {
    const phone = freshPhone()
    const owner = await makeUser({
      role: 'OWNER',
      status: 'ACTIVE',
      phone,
      phoneVerifiedAt: NOW,
      depth: 0,
      joinedVia: 'OWNER_BOOTSTRAP',
      deviceTokens: { create: { token: `${RUN}-owner-device`, apnsEnv: 'sandbox' } },
    })
    const empty = await makeUser({ status: 'PENDING', deviceTokens: { create: { token: `${RUN}-new-device`, apnsEnv: 'sandbox' } } })
    noticeKeys.push(`sign-in-added:${empty}`, `owner-sign-in-added:${empty}`)

    await expect(claimVerifiedPhone({ userId: empty, phone, name: 'X', now: NOW, ownerPhone: null })).resolves.toMatchObject({
      kind: 'linked',
      userId: owner,
    })

    expect(outbox({ to: phone }).filter((e) => e.kind === 'sms')).toHaveLength(1)
    const pushes = outbox({ to: `${RUN}-owner-device` })
    expect(pushes).toHaveLength(1)
    expect(pushes[0].body).toMatch(/new sign-in/i)
    // Never to the device that just signed in.
    expect(outbox({ to: `${RUN}-new-device` })).toHaveLength(0)
    await prisma.user.update({ where: { id: owner }, data: { role: 'CLIENT' } })
  })

  it('keeps the name when someone re-verifies their own number', async () => {
    const phone = freshPhone()
    const id = await makeUser({ status: 'ACTIVE', name: 'Kara Lee', phone, phoneVerifiedAt: new Date('2026-01-01T00:00:00Z'), depth: 1, joinedVia: 'INVITE' })

    await expect(claimVerifiedPhone({ userId: id, phone, name: 'K', now: NOW, ownerPhone: null })).resolves.toEqual({
      kind: 'verified',
      userId: id,
    })
    expect(await prisma.user.findUniqueOrThrow({ where: { id } })).toMatchObject({ name: 'Kara Lee', phoneVerifiedAt: NOW })
  })

  it('changes an ACTIVE member to a free number: she stays active and her old number is free again (S12.1)', async () => {
    const old = freshPhone()
    const next = freshPhone()
    const id = await makeUser({ status: 'ACTIVE', name: 'Kara Lee', phone: old, phoneVerifiedAt: new Date('2026-01-01T00:00:00Z'), depth: 1, joinedVia: 'INVITE' })

    await expect(claimVerifiedPhone({ userId: id, phone: next, name: 'Kara Lee', now: NOW, ownerPhone: null })).resolves.toEqual({
      kind: 'verified',
      userId: id,
    })
    expect(await prisma.user.findUniqueOrThrow({ where: { id } })).toMatchObject({
      phone: next,
      phoneVerifiedAt: NOW,
      status: 'ACTIVE',
      depth: 1,
    })
    const newcomer = await makeUser({ status: 'PENDING' })
    await expect(claimVerifiedPhone({ userId: newcomer, phone: old, name: 'Someone', now: NOW, ownerPhone: null })).resolves.toEqual({
      kind: 'verified',
      userId: newcomer,
    })
  })

  it("refuses an ACTIVE member another live member's number: phone in use, nothing changes (S12.1)", async () => {
    const theirs = freshPhone()
    const mine = freshPhone()
    await makeUser({ status: 'ACTIVE', phone: theirs, phoneVerifiedAt: NOW, depth: 1, joinedVia: 'INVITE' })
    const id = await makeUser({ status: 'ACTIVE', phone: mine, phoneVerifiedAt: NOW, depth: 1, joinedVia: 'INVITE' })

    await expect(claimVerifiedPhone({ userId: id, phone: theirs, name: 'Kara', now: NOW, ownerPhone: null })).resolves.toEqual({
      kind: 'in_use',
    })
    expect(await prisma.user.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: 'ACTIVE', phone: mine })
  })

  it('refuses to merge away a user with history: phone in use, nothing moves', async () => {
    const phone = freshPhone()
    await makeUser({ status: 'ACTIVE', phone, phoneVerifiedAt: NOW, depth: 1, joinedVia: 'INVITE' })
    const busy = await makeUser({ status: 'PENDING', messages: { create: { fromOwner: false, body: 'hi' } } })

    await expect(claimVerifiedPhone({ userId: busy, phone, name: 'Busy', now: NOW, ownerPhone: null })).resolves.toEqual({
      kind: 'in_use',
    })
    expect(await prisma.user.findUniqueOrThrow({ where: { id: busy } })).toMatchObject({ phone: null, status: 'PENDING' })
  })

  it('removes a PENDING caller who verifies a blocked number, storing neither the number nor a link', async () => {
    const phone = freshPhone()
    await prisma.blockedIdentity.create({ data: { kind: 'phone', valueHmac: identityHmac('phone', phone), name: RUN } })
    const id = await makeUser({ status: 'PENDING' })

    await expect(claimVerifiedPhone({ userId: id, phone, name: 'Rae Again', now: NOW, ownerPhone: null })).resolves.toEqual({
      kind: 'removed',
      userId: id,
    })
    expect(await prisma.user.findUniqueOrThrow({ where: { id } })).toMatchObject({
      status: 'REMOVED',
      removedAt: NOW,
      phone: null,
      phoneVerifiedAt: null,
    })
  })

  it("gives Rae's seeded number the removed outcome", async () => {
    const id = await makeUser({ status: 'PENDING' })
    await expect(
      claimVerifiedPhone({ userId: id, phone: '+15555550105', name: 'Rae', now: NOW, ownerPhone: null })
    ).resolves.toEqual({ kind: 'removed', userId: id })
  })

  it('leaves an ACTIVE member untouched when they type a blocked number', async () => {
    const phone = freshPhone()
    const mine = freshPhone()
    await prisma.blockedIdentity.create({ data: { kind: 'phone', valueHmac: identityHmac('phone', phone), name: RUN } })
    const id = await makeUser({ status: 'ACTIVE', phone: mine, phoneVerifiedAt: NOW, depth: 1, joinedVia: 'INVITE' })

    await expect(claimVerifiedPhone({ userId: id, phone, name: 'Kara', now: NOW, ownerPhone: null })).resolves.toEqual({
      kind: 'unavailable',
    })
    expect(await prisma.user.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: 'ACTIVE', phone: mine })
  })

  // The unique phone index can't settle this one: nobody writes a phone, and
  // every racer is the same user. Only CLAIM_LOCK makes the second claim see
  // that the first already merged the caller away (issue #129). Without it the
  // later racers read a caller that is about to vanish, decide to link too,
  // and fail deleting a row that is already gone: a 500 instead of signed_out.
  //
  // Whether the racers' reads overlap depends on timing, so one round only
  // sometimes catches a missing lock (in a full `pnpm test:db` run, about one
  // run in five). Many rounds, each with a fresh member and user, make it
  // near-certain; with the lock, every round is the same quick serial merge.
  const ROUNDS = 20
  it(`merges an empty user into the member once when the same claim arrives ${RACERS} times at once (${ROUNDS} rounds)`, async () => {
    const failures: string[] = []
    for (let round = 0; round < ROUNDS; round++) {
      const phone = freshPhone()
      const member = await makeUser({ status: 'ACTIVE', phone, phoneVerifiedAt: NOW, depth: 1, joinedVia: 'INVITE' })
      const providerAccountId = `${RUN}-double-submit-${round}`
      const empty = await makeUser({ status: 'PENDING', accounts: { create: { provider: 'apple', providerAccountId } } })
      noticeKeys.push(`sign-in-added:${empty}`)

      const settled = await Promise.allSettled(
        Array.from({ length: RACERS }, () => claimVerifiedPhone({ userId: empty, phone, name: 'Twice', now: NOW, ownerPhone: null }))
      )

      // Every racer answers (none throws): one links, the rest find the caller gone.
      const kinds = settled.map((s) => (s.status === 'fulfilled' ? s.value.kind : `threw ${String(s.reason).split('\n')[0]}`)).sort()
      const account = await prisma.account.findUnique({ where: { provider_providerAccountId: { provider: 'apple', providerAccountId } } })
      const outcome = {
        kinds,
        emptyGone: (await prisma.user.findUnique({ where: { id: empty } })) === null,
        accountOnMember: account?.userId === member,
        // One link, one new session, one text.
        sessions: await prisma.session.count({ where: { userId: member } }),
        texts: outbox({ to: phone }).filter((e) => e.kind === 'sms').length,
      }
      const expected = {
        kinds: ['linked', ...Array<string>(RACERS - 1).fill('signed_out')],
        emptyGone: true,
        accountOnMember: true,
        sessions: 1,
        texts: 1,
      }
      if (JSON.stringify(outcome) !== JSON.stringify(expected)) failures.push(`round ${round}: ${JSON.stringify(outcome)}`)
    }
    expect(failures).toEqual([])
  })

  it(`bootstraps exactly one owner when ${RACERS} people verify OWNER_PHONE at once`, async () => {
    const owners = await prisma.user.findMany({ where: { role: 'OWNER' }, select: { id: true } })
    await prisma.user.updateMany({ where: { id: { in: owners.map((o) => o.id) } }, data: { role: 'CLIENT' } })
    try {
      // The race needs a database with no owner. If this fails, something
      // outside this file made one: another run on the same database (#105).
      expect(await prisma.user.findMany({ where: { role: 'OWNER' }, select: { id: true, name: true } })).toEqual([])
      const ownerPhone = freshPhone()
      const racers = await Promise.all(
        Array.from({ length: RACERS }, (_, i) =>
          makeUser({ status: 'PENDING', messages: { create: { fromOwner: false, body: `racer ${i}` } } })
        )
      )

      const results = await Promise.all(
        racers.map((userId) => claimVerifiedPhone({ userId, phone: ownerPhone, name: 'Yoyo', now: NOW, ownerPhone }))
      )

      const winners = results.flatMap((r) => (r.kind === 'verified' ? [r.userId] : []))
      expect(winners).toHaveLength(1)
      expect(racers).toContain(winners[0])
      expect(results.filter((r) => r.kind === 'in_use')).toHaveLength(RACERS - 1)
      const bootstrapped = await prisma.user.findMany({ where: { role: 'OWNER' } })
      // By id, so a failure names the extra owner instead of printing { …(21) }.
      expect(bootstrapped.map((o) => o.id)).toEqual(winners)
      expect(bootstrapped[0]).toMatchObject({
        status: 'ACTIVE',
        depth: 0,
        joinedVia: 'OWNER_BOOTSTRAP',
        phone: ownerPhone,
        phoneVerifiedAt: NOW,
        admittedAt: NOW,
        invitedById: null,
      })

      // Inert from now on: the owner exists, so the next verifier is a client.
      const later = await makeUser({ status: 'PENDING' })
      await prisma.user.update({ where: { id: bootstrapped[0].id }, data: { phone: freshPhone() } })
      await claimVerifiedPhone({ userId: later, phone: ownerPhone, name: 'Late', now: NOW, ownerPhone })
      expect(await prisma.user.findUniqueOrThrow({ where: { id: later } })).toMatchObject({ role: 'CLIENT', status: 'PENDING' })
    } finally {
      await prisma.user.deleteMany({ where: { id: { in: userIds }, role: 'OWNER' } })
      await prisma.user.updateMany({ where: { id: { in: owners.map((o) => o.id) } }, data: { role: 'OWNER' } })
    }
  })
})
