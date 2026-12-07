/**
 * The App Review demo invite against the local Docker Postgres (`pnpm
 * test:db`), end to end through the real redeem transaction, notify() and the
 * Notice ledger with the fake push provider. Needs the seed's owner and her
 * dev device (`pnpm db:seed`).
 *
 * provisionDemoInvite revokes every live demo invite in the database, which is
 * what it is for; a database for tests holds none worth keeping. Everything
 * else here carries a per-run id and only those rows are removed.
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
const { hashCode } = await import('@/lib/codes')
const { previewInvite, redeemInvite } = await import('@/lib/invites')
const { endDemoSessions, provisionDemoInvite, removeDemoAccounts, revokeDemoInvites } = await import('@/lib/demoInvite')
const { signInWithIdentity } = await import('@/lib/signIn')
const { identityHmac } = await import('@/lib/blocklist')
const outbox = await import('@/lib/outbox')

const RUN = `dbtest-demo-${process.pid}-${Date.now()}`
const TERMS = 1
const NOW = new Date()
const DAY = 24 * 60 * 60 * 1000
const codes: string[] = []
// Block-list rows this file writes, by hash, so afterAll removes only those.
const blockedHmacs: string[] = []

async function pending(name: string, displayName: string) {
  const u = await prisma.user.create({ data: { id: `${RUN}-${name}`, name: displayName, status: 'PENDING', termsVersion: TERMS } })
  return { ...u, status: 'PENDING' as const }
}

async function provision() {
  const result = await provisionDemoInvite(NOW, 30)
  codes.push(result.code)
  return result
}

const demoInvite = (code: string) => prisma.invite.findUniqueOrThrow({ where: { codeHash: hashCode(code) } })

beforeAll(async () => {
  assertLocalDatabase(process.env.DATABASE_URL)
  const device = await prisma.deviceToken.findUnique({ where: { token: 'dev-owner-device' }, select: { user: { select: { role: true } } } })
  if (device?.user.role !== 'OWNER') throw new Error("the owner's dev device is missing: run `pnpm db:seed` first")
})
afterAll(async () => {
  await prisma.blockedIdentity.deleteMany({ where: { valueHmac: { in: blockedHmacs } } })
  await prisma.booking.deleteMany({ where: { clientId: { startsWith: RUN } } })
  await prisma.notice.deleteMany({ where: { key: { contains: RUN } } })
  await prisma.invite.deleteMany({ where: { OR: [{ codeHash: { in: codes.map(hashCode) } }, { id: { startsWith: RUN } }] } })
  await prisma.user.updateMany({ where: { id: { startsWith: RUN } }, data: { invitedById: null } })
  await prisma.user.deleteMany({ where: { id: { startsWith: RUN } } })
  await prisma.$disconnect()
})

describe('the App Review demo invite (Postgres)', () => {
  it('admits every reviewer who redeems it as the demo account, and Yoyo hears nothing', async () => {
    const { code } = await provision()
    const owner = await prisma.user.findFirstOrThrow({ where: { role: 'OWNER', status: 'ACTIVE' } })
    const first = await pending('reviewer-1', 'Quillon Ashgrove')
    const second = await pending('reviewer-2', 'Verity Pemberton')

    expect(await redeemInvite(first, code, NOW, TERMS)).toEqual({ kind: 'admitted' })
    expect(await redeemInvite(second, code, NOW, TERMS)).toEqual({ kind: 'admitted' })

    for (const id of [first.id, second.id]) {
      expect(await prisma.user.findUniqueOrThrow({ where: { id } })).toMatchObject({
        status: 'ACTIVE',
        isDemo: true,
        depth: 2,
        invitedById: owner.id,
        joinedVia: 'INVITE',
      })
    }
    const inv = await demoInvite(code)
    expect(inv).toMatchObject({ demo: true, usedAt: null, usedById: null, revokedAt: null, inviterId: owner.id })

    // Carry-over S8: no owner new-member push, and no Notice row for it.
    expect(await prisma.notice.count({ where: { key: `owner-new-member:${inv.id}` } })).toBe(0)
    const pushes = outbox.list({ to: 'dev-owner-device' }).filter((e) => /^New member: (Quillon|Verity)\b/.test(e.body))
    expect(pushes).toHaveLength(0)

    // No enumeration: it previews like any usable link, before and after use.
    expect(await previewInvite(code, NOW)).toEqual({ valid: true, inviterFirstName: 'Yoyo' })
  })

  it('a re-run replaces the code: the old one stops working, other invites are untouched', async () => {
    const owner = await prisma.user.findFirstOrThrow({ where: { role: 'OWNER', status: 'ACTIVE' } })
    const ordinary = await prisma.invite.create({
      data: {
        id: `${RUN}-ordinary`,
        codeHash: hashCode(`${RUN}-ordinary`),
        inviterId: owner.id,
        inviteeName: 'Friend',
        toPhone: '',
        expiresAt: new Date(NOW.getTime() + 7 * DAY),
      },
    })
    const old = await provision()
    const fresh = await provision()
    expect(fresh.code).not.toBe(old.code)
    expect(fresh.revoked).toBe(1)

    const late = await pending('reviewer-late', 'Late Reviewer')
    expect(await redeemInvite(late, old.code, NOW, TERMS)).toEqual({ kind: 'not_valid' })
    expect(await previewInvite(old.code, NOW)).toEqual({ valid: false })
    expect(await redeemInvite(late, fresh.code, NOW, TERMS)).toEqual({ kind: 'admitted' })

    expect(await prisma.invite.count({ where: { demo: true, revokedAt: null } })).toBe(1)
    expect(await prisma.invite.findUniqueOrThrow({ where: { id: ordinary.id } })).toEqual(ordinary)
  })

  it('an ordinary invite still admits at depth + 1 as a real member, and is used up', async () => {
    const owner = await prisma.user.findFirstOrThrow({ where: { role: 'OWNER', status: 'ACTIVE' } })
    await prisma.invite.create({
      data: {
        id: `${RUN}-real`,
        codeHash: hashCode(`${RUN}-real`),
        inviterId: owner.id,
        inviteeName: 'Friend',
        toPhone: '',
        expiresAt: new Date(NOW.getTime() + 7 * DAY),
      },
    })
    const friend = await pending('friend', 'Real Friend')
    expect(await redeemInvite(friend, `${RUN}-real`, NOW, TERMS)).toEqual({ kind: 'admitted' })
    expect(await prisma.user.findUniqueOrThrow({ where: { id: friend.id } })).toMatchObject({ isDemo: false, depth: 1 })
    expect(await prisma.invite.findUniqueOrThrow({ where: { id: `${RUN}-real` } })).toMatchObject({ usedById: friend.id })
  })

  it('--revoke closes the door; demo accounts already admitted stay', async () => {
    const { code } = await provision()
    const reviewer = await pending('reviewer-r', 'Rowan Hartley')
    expect(await redeemInvite(reviewer, code, NOW, TERMS)).toEqual({ kind: 'admitted' })

    expect(await revokeDemoInvites(NOW)).toBe(1)
    const after = await pending('reviewer-r2', 'Rowan Second')
    expect(await redeemInvite(after, code, NOW, TERMS)).toEqual({ kind: 'not_valid' })
    expect(await prisma.user.findUniqueOrThrow({ where: { id: reviewer.id } })).toMatchObject({ status: 'ACTIVE', isDemo: true })
  })

  // Issue #160: a leaked code's accounts are signed out and stop getting
  // pushes, and nobody else is: not the owner, not a member, not a member
  // signed in on several devices.
  it('--revoke --end-sessions ends demo accounts’ sessions and device tokens, and only theirs', async () => {
    const { code } = await provision()
    const reviewer = await pending('reviewer-e', 'Ellis Reviewer')
    expect(await redeemInvite(reviewer, code, NOW, TERMS)).toEqual({ kind: 'admitted' })
    const member = await prisma.user.create({
      data: { id: `${RUN}-member`, name: 'Real Member', status: 'ACTIVE', role: 'CLIENT', depth: 1, termsVersion: TERMS },
    })
    const later = new Date(NOW.getTime() + DAY)
    for (const [who, n] of [[reviewer.id, 2], [member.id, 2]] as const) {
      for (let i = 0; i < n; i++) {
        await prisma.session.create({ data: { tokenHash: `${RUN}-${who}-s${i}`, userId: who, expires: later } })
        await prisma.deviceToken.create({ data: { token: `${RUN}-${who}-d${i}`, userId: who } })
      }
    }
    const owner = await prisma.user.findFirstOrThrow({ where: { role: 'OWNER', status: 'ACTIVE' } })
    const othersBefore = {
      sessions: await prisma.session.count({ where: { user: { isDemo: false } } }),
      devices: await prisma.deviceToken.count({ where: { user: { isDemo: false } } }),
      ownerDevices: await prisma.deviceToken.count({ where: { userId: owner.id } }),
    }
    expect(othersBefore.ownerDevices).toBeGreaterThan(0)

    await revokeDemoInvites(NOW)
    const ended = await endDemoSessions()

    expect(ended.sessions).toBeGreaterThanOrEqual(2)
    expect(ended.devices).toBeGreaterThanOrEqual(2)
    expect(await prisma.session.count({ where: { user: { isDemo: true } } })).toBe(0)
    expect(await prisma.deviceToken.count({ where: { user: { isDemo: true } } })).toBe(0)
    expect({
      sessions: await prisma.session.count({ where: { user: { isDemo: false } } }),
      devices: await prisma.deviceToken.count({ where: { user: { isDemo: false } } }),
      ownerDevices: await prisma.deviceToken.count({ where: { userId: owner.id } }),
    }).toEqual(othersBefore)
    expect(await prisma.session.count({ where: { userId: member.id } })).toBe(2)
    expect(await prisma.deviceToken.count({ where: { userId: member.id } })).toBe(2)
    // The account itself stays (its history is the reviewer's); only access ends.
    expect(await prisma.user.findUniqueOrThrow({ where: { id: reviewer.id } })).toMatchObject({ status: 'ACTIVE', isDemo: true })
  })

  // Issue #168, ADR 0115: a leaked code's accounts are shut out for good:
  // removed, signed out and blocked by Apple ID, like any removed client; and
  // nobody else is touched.
  describe('--revoke --remove-demo-accounts', () => {
    // The seed's demo persona (and any other demo account in this database)
    // is set aside for the duration, so the run removes only demo accounts
    // this file made, and other test files keep their persona_demo. Set
    // aside, it is also a real-looking member the removal must not touch.
    let setAside: string[] = []
    beforeAll(async () => {
      const others = await prisma.user.findMany({ where: { isDemo: true, id: { not: { startsWith: RUN } } }, select: { id: true } })
      setAside = others.map((u) => u.id)
      await prisma.user.updateMany({ where: { id: { in: setAside } }, data: { isDemo: false } })
    })
    afterAll(async () => {
      await prisma.user.updateMany({ where: { id: { in: setAside } }, data: { isDemo: true } })
    })

    async function appleUser(name: string, sub: string, email: string | null) {
      const u = await pending(name, name)
      await prisma.account.create({ data: { userId: u.id, provider: 'apple', providerAccountId: sub, email } })
      await prisma.user.update({ where: { id: u.id }, data: { email } })
      blockedHmacs.push(identityHmac('apple', sub))
      if (email) blockedHmacs.push(identityHmac('email', email))
      return u
    }

    it('removes, signs out and blocks every demo account, cancels its visits, and touches nobody else', async () => {
      const { code } = await provision()
      const sub = `${RUN}.reviewer`
      const email = `${RUN}@privaterelay.appleid.com`
      const reviewer = await appleUser('reviewer-x', sub, email)
      expect(await redeemInvite(reviewer, code, NOW, TERMS)).toEqual({ kind: 'admitted' })

      const memberSub = `${RUN}.member`
      const member = await appleUser('member-x', memberSub, null)
      await prisma.user.update({ where: { id: member.id }, data: { status: 'ACTIVE', role: 'CLIENT', depth: 1 } })
      const later = new Date(NOW.getTime() + DAY)
      for (const who of [reviewer.id, member.id]) {
        await prisma.session.create({ data: { tokenHash: `${RUN}-${who}-sx`, userId: who, expires: later } })
        await prisma.deviceToken.create({ data: { token: `${RUN}-${who}-dx`, userId: who } })
      }
      // An upcoming demo visit (it holds no day, ADR 0023): removal cancels it.
      const nextWeek = new Date(NOW.getTime() + 7 * DAY).toISOString().slice(0, 10)
      const visit = await prisma.booking.create({
        data: {
          clientId: reviewer.id,
          serviceId: 'svc_gel',
          date: nextWeek,
          startMinute: 600,
          serviceName: 'Gel manicure',
          durationMinutes: 60,
          priceCents: 4500,
          status: 'BOOKED',
          dayHold: null,
        },
      })

      const owner = await prisma.user.findFirstOrThrow({ where: { role: 'OWNER', status: 'ACTIVE' } })
      const snapshot = async () => ({
        owner: await prisma.user.findUniqueOrThrow({ where: { id: owner.id } }),
        ownerSessions: await prisma.session.count({ where: { userId: owner.id } }),
        ownerDevices: await prisma.deviceToken.count({ where: { userId: owner.id } }),
        others: await prisma.user.findMany({ where: { isDemo: false }, orderBy: { id: 'asc' } }),
        otherSessions: await prisma.session.count({ where: { user: { isDemo: false } } }),
        otherDevices: await prisma.deviceToken.count({ where: { user: { isDemo: false } } }),
        blocked: await prisma.blockedIdentity.count(),
      })
      const before = await snapshot()
      expect(before.ownerDevices).toBeGreaterThan(0)

      await revokeDemoInvites(NOW)
      const result = await removeDemoAccounts(NOW)

      expect(result.accounts).toBeGreaterThanOrEqual(1)
      expect(result.cancelled).toBeGreaterThanOrEqual(1)
      expect(await prisma.user.findUniqueOrThrow({ where: { id: reviewer.id } })).toMatchObject({
        status: 'REMOVED',
        removedAt: NOW,
        isDemo: true,
      })
      expect(await prisma.booking.findUniqueOrThrow({ where: { id: visit.id } })).toMatchObject({
        status: 'CANCELLED',
        cancelledBy: 'SYSTEM',
        dayHold: null,
      })
      expect(await prisma.user.count({ where: { isDemo: true, status: { in: ['ACTIVE', 'PENDING'] } } })).toBe(0)
      expect(await prisma.session.count({ where: { user: { isDemo: true } } })).toBe(0)
      expect(await prisma.deviceToken.count({ where: { user: { isDemo: true } } })).toBe(0)
      // Blocked by Apple sub and email, with no name for Yoyo's similar-name flag.
      for (const [kind, value] of [['apple', sub], ['email', email]] as const) {
        expect(await prisma.blockedIdentity.findUnique({ where: { kind_valueHmac: { kind, valueHmac: identityHmac(kind, value) } } })).toMatchObject({
          name: null,
        })
      }

      // Nobody else: not the owner, not a member, not the set-aside persona.
      const after = await snapshot()
      expect({ ...after, blocked: undefined }).toEqual({ ...before, blocked: undefined })
      expect(after.blocked).toBe(before.blocked + 2)
      expect(await prisma.blockedIdentity.count({ where: { valueHmac: identityHmac('apple', memberSub) } })).toBe(0)

      // Signing in again lands on the removed stage, like any removed member.
      expect(await signInWithIdentity({ provider: 'apple', sub, email, emailVerified: true }, { now: NOW })).toEqual({
        kind: 'user',
        userId: reviewer.id,
      })
      expect(await prisma.user.findUniqueOrThrow({ where: { id: reviewer.id }, select: { status: true } })).toEqual({ status: 'REMOVED' })
      // Once the account is gone (the removed person deleted it), the block refuses the Apple ID.
      await prisma.account.deleteMany({ where: { userId: reviewer.id } })
      expect(await signInWithIdentity({ provider: 'apple', sub }, { now: NOW })).toEqual({ kind: 'blocked' })
    })

    it('a fresh demo:invite lifts no block; a reviewer with a different Apple ID gets in', async () => {
      const blockedBefore = await prisma.blockedIdentity.count({ where: { valueHmac: { in: blockedHmacs } } })
      const { code } = await provision()

      expect(await prisma.blockedIdentity.count({ where: { valueHmac: { in: blockedHmacs } } })).toBe(blockedBefore)
      expect(await signInWithIdentity({ provider: 'apple', sub: `${RUN}.reviewer` }, { now: NOW })).toEqual({ kind: 'blocked' })

      const next = await appleUser('reviewer-next', `${RUN}.next-reviewer`, null)
      expect(await redeemInvite(next, code, NOW, TERMS)).toEqual({ kind: 'admitted' })
      expect(await prisma.user.findUniqueOrThrow({ where: { id: next.id } })).toMatchObject({ status: 'ACTIVE', isDemo: true })
    })

    it('a second run removes only the demo accounts admitted since, and is safe to repeat', async () => {
      await revokeDemoInvites(NOW)
      expect((await removeDemoAccounts(NOW)).accounts).toBe(1)
      expect((await removeDemoAccounts(NOW)).accounts).toBe(0)
    })
  })
})
