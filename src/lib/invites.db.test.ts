/**
 * redeemInvite against the local Docker Postgres (`pnpm test:db`). The
 * single-use claim (first redeemer wins, ADR 0110), the PENDING-only admit,
 * the rollback when either touches no row, and the inviter lock are all
 * enforced by SQL, so they are proven here under real concurrency rather than
 * with mocks. The owner's new-member push runs through the real notify() and
 * Notice ledger with the fake push provider, so it needs the seed's owner and
 * her dev device (`pnpm db:seed`).
 *
 * The database is shared with other work, so every row here carries a per-run
 * id and only those are removed.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { config } from 'dotenv'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
config({ path: join(root, '.env.local'), quiet: true })
config({ path: join(root, '.env'), quiet: true })

// Imported after dotenv so the client reads the local DATABASE_URL.
const { prisma } = await import('@/lib/db')
const { assertLocalDatabase } = await import('@/lib/localDbGuard')
const { hashCode } = await import('@/lib/codes')
const { redeemInvite } = await import('@/lib/invites')
const { submitJoinRequest } = await import('@/lib/joinRequests')
const { getSettings } = await import('@/lib/settings')
const outbox = await import('@/lib/outbox')

const RUN = `dbtest-invites-${process.pid}-${Date.now()}`
// A name no seeded member is close to, so the request's match is ours alone.
const JR_MEMBER = 'Philippa Quarrendon'
let phrase = ''
const RACERS = 8
const TERMS = 1
const NOW = new Date()
const DAY = 24 * 60 * 60 * 1000

async function member(name: string, depth: number) {
  return prisma.user.create({
    data: { id: `${RUN}-${name}`, name, status: 'ACTIVE', depth, joinedVia: 'INVITE', termsVersion: TERMS },
  })
}

// No phone and no phoneVerifiedAt: there is no phone step (ADR 0110).
async function pending(name: string, displayName = name) {
  return prisma.user.create({
    data: { id: `${RUN}-${name}`, name: displayName, status: 'PENDING', termsVersion: TERMS },
  })
}

// Bound to nothing but its code (ADR 0110): `toPhone` is the kept, required
// column, always "".
async function invite(code: string, inviterId: string, over: { expiresAt?: Date; inviteeName?: string } = {}) {
  return prisma.invite.create({
    data: {
      id: `${RUN}-${code}`,
      codeHash: hashCode(`${RUN}-${code}`),
      inviterId,
      inviteeName: over.inviteeName ?? 'Friend',
      toPhone: '',
      expiresAt: over.expiresAt ?? new Date(NOW.getTime() + 7 * DAY),
    },
  })
}

const redeemer = (u: {
  id: string
  status: string
  name: string | null
  termsVersion: number | null
}) => ({ ...u, status: u.status as 'PENDING' })

/** Pushes to Yoyo's seeded dev device that name this member (the fake provider's outbox). */
const newMemberPushes = (firstName: string) =>
  outbox.list({ to: 'dev-owner-device' }).filter((e) => e.body.startsWith(`New member: ${firstName},`))

const userRow = (id: string) =>
  prisma.user.findUniqueOrThrow({
    where: { id },
    select: { status: true, depth: true, invitedById: true, joinedVia: true, admittedAt: true },
  })
const inviteRow = (id: string) =>
  prisma.invite.findUniqueOrThrow({ where: { id }, select: { usedAt: true, usedById: true } })

beforeAll(async () => {
  assertLocalDatabase(process.env.DATABASE_URL)
  phrase = (await getSettings()).secretPhrase
  const device = await prisma.deviceToken.findUnique({ where: { token: 'dev-owner-device' }, select: { user: { select: { role: true } } } })
  if (device?.user.role !== 'OWNER') throw new Error("the owner's dev device is missing: run `pnpm db:seed` first")
})
afterAll(async () => {
  await prisma.notice.deleteMany({ where: { key: { contains: RUN } } })
  await prisma.invite.deleteMany({ where: { id: { startsWith: RUN } } })
  await prisma.rateLimit.deleteMany({ where: { key: { contains: RUN } } })
  // Children before parents: invitedById points at the inviters.
  await prisma.user.updateMany({ where: { id: { startsWith: RUN } }, data: { invitedById: null } })
  await prisma.user.deleteMany({ where: { id: { startsWith: RUN } } })
  await prisma.$disconnect()
})

describe('redeemInvite (Postgres)', () => {
  it('admits at inviter depth + 1 and marks the invite used', async () => {
    const kara = await member('kara-a', 1)
    const nina = await pending('nina-a')
    const inv = await invite('a', kara.id)

    expect(await redeemInvite(redeemer(nina), `${RUN}-a`, NOW, TERMS)).toEqual({ kind: 'admitted' })
    expect(await userRow(nina.id)).toMatchObject({ status: 'ACTIVE', depth: 2, invitedById: kara.id, joinedVia: 'INVITE' })
    expect(await inviteRow(inv.id)).toMatchObject({ usedById: nina.id })
  })

  it('admits a user who never verified a phone (ADR 0110: no phone step)', async () => {
    const kara = await member('kara-nophone', 1)
    const nina = await pending('nina-nophone')
    expect(await prisma.user.findUniqueOrThrow({ where: { id: nina.id } })).toMatchObject({ phone: null, phoneVerifiedAt: null })
    await invite('nophone', kara.id)

    expect(await redeemInvite(redeemer(nina), `${RUN}-nophone`, NOW, TERMS)).toEqual({ kind: 'admitted' })
    expect(await userRow(nina.id)).toMatchObject({ status: 'ACTIVE', depth: 2, invitedById: kara.id, joinedVia: 'INVITE' })
  })

  it(`${RACERS} different people redeeming one link at once: exactly one wins, the rest get not_valid`, async () => {
    const kara = await member('kara-b', 1)
    const racers = await Promise.all(Array.from({ length: RACERS }, (_, i) => pending(`racer-b${i}`)))
    const inv = await invite('b', kara.id)

    const results = await Promise.all(racers.map((r) => redeemInvite(redeemer(r), `${RUN}-b`, NOW, TERMS)))
    expect(results.filter((r) => r.kind === 'admitted')).toHaveLength(1)
    expect(results.filter((r) => r.kind === 'not_valid')).toHaveLength(RACERS - 1)

    const winner = racers[results.findIndex((r) => r.kind === 'admitted')]
    expect(await inviteRow(inv.id)).toMatchObject({ usedById: winner.id })
    const statuses = await prisma.user.findMany({ where: { id: { in: racers.map((r) => r.id) } }, select: { status: true } })
    expect(statuses.filter((u) => u.status === 'ACTIVE')).toHaveLength(1)
  })

  it(`the same person redeeming one link ${RACERS} times at once is admitted once`, async () => {
    const kara = await member('kara-b2', 1)
    const nina = await pending('nina-b2')
    const inv = await invite('b2', kara.id)

    const results = await Promise.all(
      Array.from({ length: RACERS }, () => redeemInvite(redeemer(nina), `${RUN}-b2`, NOW, TERMS))
    )
    expect(results.filter((r) => r.kind === 'admitted')).toHaveLength(1)
    expect(results.filter((r) => r.kind === 'not_valid')).toHaveLength(RACERS - 1)
    expect(await inviteRow(inv.id)).toMatchObject({ usedById: nina.id })
  })

  // ADR 0110: the invite names a friend only as the inviter's label. Whoever
  // redeems it first is admitted; the named friend, coming second, is refused
  // like any used link.
  it('someone other than the named friend redeems first and is admitted; the friend then gets not_valid', async () => {
    const kara = await member('kara-s', 1)
    const stranger = await pending('stranger-s', 'Sam Rivera')
    const lee = await pending('lee-s', 'Lee Wong')
    const inv = await invite('s', kara.id, { inviteeName: 'Lee Wong' })

    expect(await redeemInvite(redeemer(stranger), `${RUN}-s`, NOW, TERMS)).toEqual({ kind: 'admitted' })
    expect(await userRow(stranger.id)).toMatchObject({ status: 'ACTIVE', depth: 2, invitedById: kara.id, joinedVia: 'INVITE' })
    // Redeem never writes the name (the owner's follow-up ruling on Q2).
    expect((await prisma.user.findUniqueOrThrow({ where: { id: stranger.id } })).name).toBe('Sam Rivera')

    expect(await redeemInvite(redeemer(lee), `${RUN}-s`, NOW, TERMS)).toEqual({ kind: 'not_valid' })
    expect((await userRow(lee.id)).status).toBe('PENDING')
    expect(await inviteRow(inv.id)).toMatchObject({ usedById: stranger.id })
  })

  it('a second redeemer of a used link gets not_valid, and nothing about them changes', async () => {
    const kara = await member('kara-t', 1)
    const first = await pending('first-t')
    const second = await pending('second-t')
    await invite('t', kara.id)
    await redeemInvite(redeemer(first), `${RUN}-t`, NOW, TERMS)
    const before = await userRow(second.id)

    expect(await redeemInvite(redeemer(second), `${RUN}-t`, NOW, TERMS)).toEqual({ kind: 'not_valid' })
    expect(await userRow(second.id)).toEqual(before)
  })

  it('the owner gets one new-member push, and only one, even when the redeem is retried', async () => {
    const kara = await prisma.user.update({ where: { id: (await member('kara-u', 1)).id }, data: { name: 'Kara Lee' } })
    const ottoline = await pending('ottoline-u', 'Ottoline Vance')
    const other = await pending('other-u', 'Bartholomew Quince')
    const inv = await invite('u', kara.id)
    const key = `owner-new-member:${inv.id}`

    expect(await redeemInvite(redeemer(ottoline), `${RUN}-u`, NOW, TERMS)).toEqual({ kind: 'admitted' })
    // A retry from the app: the caller now reads as ACTIVE (a no-op), or a
    // stale PENDING read of the same person (the claim finds the invite used).
    const fresh = await prisma.user.findUniqueOrThrow({ where: { id: ottoline.id } })
    expect(await redeemInvite(redeemer(fresh), `${RUN}-u`, NOW, TERMS)).toEqual({ kind: 'already_member' })
    expect(await redeemInvite(redeemer(ottoline), `${RUN}-u`, NOW, TERMS)).toEqual({ kind: 'not_valid' })
    // And someone else trying the same link afterwards.
    expect(await redeemInvite(redeemer(other), `${RUN}-u`, NOW, TERMS)).toEqual({ kind: 'not_valid' })

    const notices = await prisma.notice.findMany({ where: { key } })
    expect(notices).toHaveLength(1)
    expect(notices[0]).toMatchObject({ status: 'sent', channel: 'push' })

    const pushes = newMemberPushes('Ottoline')
    expect(pushes).toHaveLength(1)
    expect(pushes[0]).toMatchObject({ kind: 'push', body: 'New member: Ottoline, via Kara', route: '/owner/today' })
    expect(newMemberPushes('Bartholomew')).toHaveLength(0)
  })

  it('one person redeeming two links at once: one wins, the other stays unused', async () => {
    const yoyo = await member('yoyo-c', 0)
    const kara = await member('kara-c', 1)
    const nina = await pending('nina-c')
    const fromYoyo = await invite('c1', yoyo.id)
    const fromKara = await invite('c2', kara.id)

    const results = await Promise.all([
      redeemInvite(redeemer(nina), `${RUN}-c1`, NOW, TERMS),
      redeemInvite(redeemer(nina), `${RUN}-c2`, NOW, TERMS),
    ])
    expect(results.map((r) => r.kind).sort()).toEqual(['admitted', 'not_valid'])

    const [a, b] = [await inviteRow(fromYoyo.id), await inviteRow(fromKara.id)]
    expect([a.usedById, b.usedById].filter(Boolean)).toEqual([nina.id])
    const winner = a.usedById ? yoyo : kara
    expect(await userRow(nina.id)).toMatchObject({ invitedById: winner.id, depth: winner.depth! + 1 })
  })

  it('an ACTIVE member redeeming a link changes nothing', async () => {
    const yoyo = await member('yoyo-d', 0)
    const kara = await member('kara-d', 1)
    const mia = await prisma.user.update({
      where: { id: (await member('mia-d', 2)).id },
      data: { invitedById: kara.id, admittedAt: new Date(NOW.getTime() - 90 * DAY) },
    })
    const before = await userRow(mia.id)
    const inv = await invite('d', yoyo.id)

    expect(await redeemInvite({ ...mia, status: 'ACTIVE' }, `${RUN}-d`, NOW, TERMS)).toEqual({ kind: 'already_member' })
    expect(await userRow(mia.id)).toEqual(before)
    expect(await inviteRow(inv.id)).toEqual({ usedAt: null, usedById: null })
  })

  it('rolls the claim back when the redeemer is no longer PENDING (stale caller)', async () => {
    const kara = await member('kara-e', 1)
    const mia = await member('mia-e', 2)
    const before = await userRow(mia.id)
    const inv = await invite('e', kara.id)

    // The caller row says PENDING (read before a concurrent admission); the database says ACTIVE.
    expect(await redeemInvite({ ...mia, status: 'PENDING' }, `${RUN}-e`, NOW, TERMS)).toEqual({ kind: 'not_valid' })
    expect(await inviteRow(inv.id)).toEqual({ usedAt: null, usedById: null })
    expect(await userRow(mia.id)).toEqual(before)
  })

  it('refuses an expired link, writing nothing', async () => {
    const kara = await member('kara-f', 1)
    const nina = await pending('nina-f')
    const expired = await invite('f2', kara.id, { expiresAt: new Date(NOW.getTime() - 1) })

    expect(await redeemInvite(redeemer(nina), `${RUN}-f2`, NOW, TERMS)).toEqual({ kind: 'not_valid' })
    expect(await inviteRow(expired.id)).toEqual({ usedAt: null, usedById: null })
    expect((await userRow(nina.id)).status).toBe('PENDING')
  })

  it('refuses an invite whose inviter was removed', async () => {
    const kara = await member('kara-g', 1)
    const nina = await pending('nina-g')
    const inv = await invite('g', kara.id)
    await prisma.user.update({ where: { id: kara.id }, data: { status: 'REMOVED' } })

    expect(await redeemInvite(redeemer(nina), `${RUN}-g`, NOW, TERMS)).toEqual({ kind: 'not_valid' })
    expect(await inviteRow(inv.id)).toEqual({ usedAt: null, usedById: null })
    expect((await userRow(nina.id)).status).toBe('PENDING')
  })

  // Owner ruling (review of PR #106): the invite is a separate door. Admission
  // through it ends a live join request in the same transaction, so the
  // member's vouch link goes dead and no card ever reaches Yoyo.
  it('admission through an invite deletes a live join request and its confirmations', async () => {
    const kara = await prisma.user.update({
      where: { id: (await member('kara-i', 1)).id },
      data: { name: JR_MEMBER },
    })
    const nina = await pending('nina-i')
    const filed = await submitJoinRequest(
      { ...nina, status: 'PENDING' },
      { phrase, name: 'Nina Newcomer', knownMembers: [JR_MEMBER, 'Jen S.'] },
      NOW,
      `${RUN}-ip`
    )
    expect(filed.stage).toBe('request_pending')
    const request = await prisma.joinRequest.findUniqueOrThrow({
      where: { requesterId: nina.id },
      include: { confirmations: true },
    })
    expect(request.confirmations.map((c) => c.memberId)).toContain(kara.id)

    await invite('i', kara.id)
    expect(await redeemInvite(redeemer(nina), `${RUN}-i`, NOW, TERMS)).toEqual({ kind: 'admitted' })

    expect(await userRow(nina.id)).toMatchObject({ status: 'ACTIVE', depth: 2, invitedById: kara.id, joinedVia: 'INVITE' })
    expect(await prisma.joinRequest.findUnique({ where: { id: request.id } })).toBeNull()
    expect(await prisma.joinConfirmation.count({ where: { requestId: request.id } })).toBe(0)
    // Nothing about the request was sent or queued for Yoyo.
    expect(await prisma.notice.count({ where: { key: { contains: request.id } } })).toBe(0)
  })

  it('a declined requester can still be admitted by an invite (a separate door); the old request goes', async () => {
    const kara = await member('kara-j', 1)
    const nina = await pending('nina-j')
    await prisma.joinRequest.create({
      data: {
        id: `${RUN}-jr-j`,
        requesterId: nina.id,
        nameGiven: 'Nina Declined',
        phraseOk: true,
        status: 'DECLINED',
        deadlineAt: NOW,
      },
    })
    await invite('j', kara.id)

    expect(await redeemInvite(redeemer(nina), `${RUN}-j`, NOW, TERMS)).toEqual({ kind: 'admitted' })
    expect(await prisma.joinRequest.findUnique({ where: { id: `${RUN}-jr-j` } })).toBeNull()
  })

  it('a refused redeem leaves the join request alone', async () => {
    const kara = await member('kara-k', 1)
    const nina = await pending('nina-k')
    await prisma.joinRequest.create({
      data: {
        id: `${RUN}-jr-k`,
        requesterId: nina.id,
        nameGiven: 'Nina Waiting',
        phraseOk: true,
        status: 'CONFIRMING',
        deadlineAt: new Date(NOW.getTime() + DAY),
      },
    })
    await invite('k', kara.id, { expiresAt: new Date(NOW.getTime() - 1) })

    expect(await redeemInvite(redeemer(nina), `${RUN}-k`, NOW, TERMS)).toEqual({ kind: 'not_valid' })
    expect(await prisma.joinRequest.findUnique({ where: { id: `${RUN}-jr-k` } })).not.toBeNull()
  })

  it('a removal committing while the redeem waits on the inviter lock wins', async () => {
    const kara = await member('kara-h', 1)
    const nina = await pending('nina-h')
    const inv = await invite('h', kara.id)

    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    let locked!: () => void
    const holding = new Promise<void>((resolve) => (locked = resolve))
    const removal = prisma.$transaction(
      async (tx) => {
        await tx.user.update({ where: { id: kara.id }, data: { status: 'REMOVED' } })
        locked()
        await gate
      },
      { timeout: 10_000 }
    )
    await holding

    const redeem = redeemInvite(redeemer(nina), `${RUN}-h`, NOW, TERMS)
    // Give the redeem time to reach FOR SHARE and block on the removal's row lock.
    await new Promise((r) => setTimeout(r, 300))
    release()
    await removal

    expect(await redeem).toEqual({ kind: 'not_valid' })
    expect(await inviteRow(inv.id)).toEqual({ usedAt: null, usedById: null })
    expect((await userRow(nina.id)).status).toBe('PENDING')
  })
})
