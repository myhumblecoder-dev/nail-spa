/**
 * redeemInvite against the local Docker Postgres (`pnpm test:db`). The
 * single-use claim, the PENDING-only admit, the rollback when either touches
 * no row, and the inviter lock are all enforced by SQL, so they are proven
 * here under real concurrency rather than with mocks.
 *
 * The database is shared with other work, so every row here carries a per-run
 * id (and per-run phone numbers) and only those are removed.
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

const RUN = `dbtest-invites-${process.pid}-${Date.now()}`
// A name no seeded member is close to, so the request's match is ours alone.
const JR_MEMBER = 'Philippa Quarrendon'
let phrase = ''
const RACERS = 8
const TERMS = 1
const NOW = new Date()
const DAY = 24 * 60 * 60 * 1000
let seq = 0

// Unique per run so parallel runs and the seed never collide on User.phone.
function phone() {
  seq += 1
  const n = (process.pid * 100 + seq) % 10_000_000
  return `+1999${String(n).padStart(7, '0')}`
}

async function member(name: string, depth: number) {
  return prisma.user.create({
    data: { id: `${RUN}-${name}`, name, status: 'ACTIVE', depth, joinedVia: 'INVITE', phone: phone(), phoneVerifiedAt: NOW, termsVersion: TERMS },
  })
}

async function pending(name: string) {
  return prisma.user.create({
    data: { id: `${RUN}-${name}`, name, status: 'PENDING', phone: phone(), phoneVerifiedAt: NOW, termsVersion: TERMS },
  })
}

async function invite(code: string, inviterId: string, toPhone: string, over: { expiresAt?: Date } = {}) {
  return prisma.invite.create({
    data: {
      id: `${RUN}-${code}`,
      codeHash: hashCode(`${RUN}-${code}`),
      inviterId,
      inviteeName: 'Friend',
      toPhone,
      expiresAt: over.expiresAt ?? new Date(NOW.getTime() + 7 * DAY),
    },
  })
}

const redeemer = (u: { id: string; status: string; phone: string | null; phoneVerifiedAt: Date | null; termsVersion: number | null }) =>
  ({ ...u, status: u.status as 'PENDING' })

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
})
afterAll(async () => {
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
    const inv = await invite('a', kara.id, nina.phone!)

    expect(await redeemInvite(redeemer(nina), `${RUN}-a`, NOW, TERMS)).toEqual({ kind: 'admitted' })
    expect(await userRow(nina.id)).toMatchObject({ status: 'ACTIVE', depth: 2, invitedById: kara.id, joinedVia: 'INVITE' })
    expect(await inviteRow(inv.id)).toMatchObject({ usedById: nina.id })
  })

  it(`two (${RACERS}) concurrent redemptions of one invite: exactly one wins`, async () => {
    const kara = await member('kara-b', 1)
    const nina = await pending('nina-b')
    const inv = await invite('b', kara.id, nina.phone!)

    const results = await Promise.all(
      Array.from({ length: RACERS }, () => redeemInvite(redeemer(nina), `${RUN}-b`, NOW, TERMS))
    )
    expect(results.filter((r) => r.kind === 'admitted')).toHaveLength(1)
    expect(results.filter((r) => r.kind === 'not_valid')).toHaveLength(RACERS - 1)
    expect(await inviteRow(inv.id)).toMatchObject({ usedById: nina.id })
  })

  it('two invites to one number redeemed at once: one wins, the other stays unused', async () => {
    const yoyo = await member('yoyo-c', 0)
    const kara = await member('kara-c', 1)
    const nina = await pending('nina-c')
    const fromYoyo = await invite('c1', yoyo.id, nina.phone!)
    const fromKara = await invite('c2', kara.id, nina.phone!)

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

  it('an ACTIVE member redeeming an invite sent to their number changes nothing', async () => {
    const yoyo = await member('yoyo-d', 0)
    const kara = await member('kara-d', 1)
    const mia = await prisma.user.update({
      where: { id: (await member('mia-d', 2)).id },
      data: { invitedById: kara.id, admittedAt: new Date(NOW.getTime() - 90 * DAY) },
    })
    const before = await userRow(mia.id)
    const inv = await invite('d', yoyo.id, mia.phone!)

    expect(await redeemInvite({ ...mia, status: 'ACTIVE' }, `${RUN}-d`, NOW, TERMS)).toEqual({ kind: 'already_member' })
    expect(await userRow(mia.id)).toEqual(before)
    expect(await inviteRow(inv.id)).toEqual({ usedAt: null, usedById: null })
  })

  it('rolls the claim back when the redeemer is no longer PENDING (stale caller)', async () => {
    const kara = await member('kara-e', 1)
    const mia = await member('mia-e', 2)
    const before = await userRow(mia.id)
    const inv = await invite('e', kara.id, mia.phone!)

    // The caller row says PENDING (read before a concurrent admission); the database says ACTIVE.
    expect(await redeemInvite({ ...mia, status: 'PENDING' }, `${RUN}-e`, NOW, TERMS)).toEqual({ kind: 'not_valid' })
    expect(await inviteRow(inv.id)).toEqual({ usedAt: null, usedById: null })
    expect(await userRow(mia.id)).toEqual(before)
  })

  it('refuses a forwarded link and an expired one, writing nothing', async () => {
    const kara = await member('kara-f', 1)
    const nina = await pending('nina-f')
    const other = await pending('other-f')
    const forwarded = await invite('f1', kara.id, other.phone!)
    const expired = await invite('f2', kara.id, nina.phone!, { expiresAt: new Date(NOW.getTime() - 1) })

    expect(await redeemInvite(redeemer(nina), `${RUN}-f1`, NOW, TERMS)).toEqual({ kind: 'not_valid' })
    expect(await redeemInvite(redeemer(nina), `${RUN}-f2`, NOW, TERMS)).toEqual({ kind: 'not_valid' })
    expect(await inviteRow(forwarded.id)).toEqual({ usedAt: null, usedById: null })
    expect(await inviteRow(expired.id)).toEqual({ usedAt: null, usedById: null })
    expect((await userRow(nina.id)).status).toBe('PENDING')
  })

  it('refuses an invite whose inviter was removed', async () => {
    const kara = await member('kara-g', 1)
    const nina = await pending('nina-g')
    const inv = await invite('g', kara.id, nina.phone!)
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

    await invite('i', kara.id, nina.phone!)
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
    await invite('j', kara.id, nina.phone!)

    expect(await redeemInvite(redeemer(nina), `${RUN}-j`, NOW, TERMS)).toEqual({ kind: 'admitted' })
    expect(await prisma.joinRequest.findUnique({ where: { id: `${RUN}-jr-j` } })).toBeNull()
  })

  it('a refused redeem leaves the join request alone', async () => {
    const kara = await member('kara-k', 1)
    const nina = await pending('nina-k')
    const other = await pending('other-k')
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
    await invite('k', kara.id, other.phone!)

    expect(await redeemInvite(redeemer(nina), `${RUN}-k`, NOW, TERMS)).toEqual({ kind: 'not_valid' })
    expect(await prisma.joinRequest.findUnique({ where: { id: `${RUN}-jr-k` } })).not.toBeNull()
  })

  it('a removal committing while the redeem waits on the inviter lock wins', async () => {
    const kara = await member('kara-h', 1)
    const nina = await pending('nina-h')
    const inv = await invite('h', kara.id, nina.phone!)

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
