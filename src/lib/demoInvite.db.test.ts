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
const { endDemoSessions, provisionDemoInvite, revokeDemoInvites } = await import('@/lib/demoInvite')
const outbox = await import('@/lib/outbox')

const RUN = `dbtest-demo-${process.pid}-${Date.now()}`
const TERMS = 1
const NOW = new Date()
const DAY = 24 * 60 * 60 * 1000
const codes: string[] = []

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
})
