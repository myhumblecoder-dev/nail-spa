import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db'
import { notifyOwner } from '@/lib/notify'
import { getSettings } from '@/lib/settings'
import { hashCode } from '@/lib/codes'
import * as invites from './invites'
import { createInvite, inviteListState, listInvites, parseInviteBody, previewInvite, redeemInvite, revokeInvite } from './invites'

vi.mock('@/lib/db', () => ({
  prisma: {
    $transaction: vi.fn(),
    user: { findUnique: vi.fn() },
    invite: { create: vi.fn(), findUnique: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), updateMany: vi.fn() },
  },
}))
vi.mock('@/lib/notify', () => ({ notifyOwner: vi.fn() }))
vi.mock('@/lib/settings', () => ({ getSettings: vi.fn() }))
vi.mock('@/lib/codes', async (orig) => ({
  ...(await orig<typeof import('@/lib/codes')>()),
  newCode: vi.fn(() => 'CODE0000000000000000AA'),
}))

const db = vi.mocked(prisma, true)
const mockNotifyOwner = vi.mocked(notifyOwner)

// 10:00 on Tue 1 Dec in New York.
const NOW = new Date('2026-12-01T15:00:00Z')
const DAY = 24 * 60 * 60 * 1000
const CODE = 'CODE0000000000000000AA'

const kara = { id: 'persona_l1', status: 'ACTIVE' as const, depth: 1, name: 'Kara Lee' }
const yoyo = { id: 'persona_owner', status: 'ACTIVE' as const, depth: 0, name: 'Yoyo' }
const mia = { id: 'persona_l2', status: 'ACTIVE' as const, depth: 2, name: 'Mia Chen' }

const inviteRow = (over: Record<string, unknown> = {}) => ({
  id: 'inv_1',
  inviterId: kara.id,
  inviteeName: 'Lee Wong',
  toPhone: '',
  expiresAt: new Date(NOW.getTime() + 7 * DAY),
  usedAt: null,
  revokedAt: null,
  createdAt: NOW,
  ...over,
})

beforeEach(() => {
  vi.resetAllMocks()
  process.env.LINK_BASE = 'nailspa://'
  vi.mocked(getSettings).mockResolvedValue({ inviteTtlDays: 7, timezone: 'America/New_York' } as never)
  db.user.findUnique.mockResolvedValue(null)
  db.invite.create.mockImplementation((async ({ data }: { data: Record<string, unknown> }) => ({
    ...inviteRow(),
    ...data,
  })) as never)
  mockNotifyOwner.mockResolvedValue({ status: 'sent', channels: ['push'] })
})
afterEach(() => {
  delete process.env.LINK_BASE
})

describe('inviteListState', () => {
  it('maps the stored state to what the inviter sees', () => {
    expect(inviteListState(inviteRow(), NOW)).toBe('sent')
    expect(inviteListState(inviteRow({ usedAt: NOW }), NOW)).toBe('joined')
    expect(inviteListState(inviteRow({ expiresAt: NOW }), NOW)).toBe('expired')
    expect(inviteListState(inviteRow({ revokedAt: NOW }), NOW)).toBe('revoked')
  })
})

describe('parseInviteBody', () => {
  it('takes only a name, cleaned', () => {
    expect(parseInviteBody({ name: '  Lee   Wong ' })).toEqual({ ok: true, name: 'Lee Wong' })
  })

  // ADR 0110: an invite is bound to nothing but its code. An app build that
  // still sends a phone (PR #140) keeps working: the key is ignored, whatever
  // it holds, and never refuses the invite.
  it('ignores a phone key, leniently, even a malformed one', () => {
    for (const phone of ['(555) 555-0107', '12345', '+447700900123', 42, '', null]) {
      expect(parseInviteBody({ name: 'Lee Wong', phone })).toEqual({ ok: true, name: 'Lee Wong' })
    }
  })

  // The invitee name is the inviter's label, stored, listed and shown to
  // Yoyo, so it follows the shared text-safe rule (src/lib/personName.ts).
  it('refuses a phishing payload and other unsafe names', () => {
    for (const name of [
      'Lee. Your Venmo is locked, verify at evil.example',
      'Lee\nCall 555-555-0199 now',
      'https://evil.example',
      'L',
      'Lee 2',
      'a'.repeat(61),
      undefined,
    ]) {
      expect(parseInviteBody({ name, phone: '+15555550107' })).toEqual({ ok: false, error: 'bad_name' })
    }
    expect(parseInviteBody(null)).toEqual({ ok: false, error: 'bad_name' })
  })
})

describe('createInvite', () => {
  const lee = { name: 'Lee Wong' }

  it('stores only the hash of the code, no phone, and expires after inviteTtlDays', async () => {
    const result = await createInvite(kara, lee, NOW)

    expect(result).toEqual({ ok: true, invite: expect.objectContaining({ id: 'inv_1' }), link: `nailspa://i/${CODE}` })
    const data = db.invite.create.mock.calls[0][0].data as Record<string, unknown>
    expect(data).toEqual({
      codeHash: hashCode(CODE),
      inviterId: kara.id,
      inviteeName: 'Lee Wong',
      // A required column kept for the schema (additive only); ADR 0110.
      toPhone: '',
      expiresAt: new Date(NOW.getTime() + 7 * DAY),
      createdAt: NOW,
    })
    expect(JSON.stringify(data)).not.toContain(CODE)
  })

  // ADR 0110: the inviter shares the link; the studio sends nothing.
  it('sends nothing and looks no one up', async () => {
    await createInvite(kara, lee, NOW)
    expect(db.user.findUnique).not.toHaveBeenCalled()
    expect(mockNotifyOwner).not.toHaveBeenCalled()
    expect('sendInviteText' in invites).toBe(false)
  })

  it('lets the owner invite (depth 0)', async () => {
    expect(await createInvite(yoyo, lee, NOW)).toMatchObject({ ok: true })
  })

  it('refuses a level-2 member, writing nothing', async () => {
    expect(await createInvite(mia, lee, NOW)).toEqual({ ok: false, error: 'cannot_invite' })
    expect(db.invite.create).not.toHaveBeenCalled()
  })

  it('refuses anyone not ACTIVE, or with no depth', async () => {
    for (const inviter of [{ ...kara, status: 'REMOVED' as const }, { ...kara, status: 'PENDING' as const }, { ...kara, depth: null }]) {
      expect(await createInvite(inviter, lee, NOW)).toMatchObject({ ok: false })
    }
    expect(db.invite.create).not.toHaveBeenCalled()
  })
})

describe('listInvites', () => {
  it("reads only the caller's invites, newest first", async () => {
    db.invite.findMany.mockResolvedValue([inviteRow()] as never)
    expect(await listInvites(kara.id)).toHaveLength(1)
    expect(db.invite.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { inviterId: kara.id }, orderBy: { createdAt: 'desc' } })
    )
  })
})

describe('revokeInvite', () => {
  it('revokes only my own unused invite, keeping the first revoke time', async () => {
    db.invite.updateMany.mockResolvedValue({ count: 1 } as never)
    db.invite.findFirst.mockResolvedValue(inviteRow({ revokedAt: NOW }) as never)

    expect(await revokeInvite(kara.id, 'inv_1', NOW)).toMatchObject({ id: 'inv_1', revokedAt: NOW })
    expect(db.invite.updateMany).toHaveBeenCalledWith({
      where: { id: 'inv_1', inviterId: kara.id, usedAt: null, revokedAt: null },
      data: { revokedAt: NOW },
    })
    expect(db.invite.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'inv_1', inviterId: kara.id, usedAt: null } })
    )
  })

  it("is null for someone else's, a used or a missing invite", async () => {
    db.invite.updateMany.mockResolvedValue({ count: 0 } as never)
    db.invite.findFirst.mockResolvedValue(null)
    expect(await revokeInvite(kara.id, 'inv_other', NOW)).toBeNull()
  })
})

describe('previewInvite', () => {
  const withInviter = (over: Record<string, unknown> = {}, inviter: Record<string, unknown> = {}) => ({
    ...inviteRow(over),
    inviter: { status: 'ACTIVE', name: 'Kara Lee', ...inviter },
  })

  it('is valid with the inviter first name for a usable code, looked up by hash', async () => {
    db.invite.findUnique.mockResolvedValue(withInviter() as never)
    expect(await previewInvite(CODE, NOW)).toEqual({ valid: true, inviterFirstName: 'Kara' })
    expect(db.invite.findUnique.mock.calls[0][0]).toMatchObject({ where: { codeHash: hashCode(CODE) } })
  })

  it('is exactly {valid:false} for unknown, expired, used, revoked, and a no-longer-active inviter', async () => {
    const cases = [
      null,
      withInviter({ expiresAt: NOW }),
      withInviter({ usedAt: NOW }),
      withInviter({ revokedAt: NOW }),
      withInviter({}, { status: 'REMOVED' }),
      withInviter({}, { status: 'DELETED' }),
    ]
    for (const row of cases) {
      db.invite.findUnique.mockResolvedValue(row as never)
      expect(JSON.stringify(await previewInvite(CODE, NOW))).toBe('{"valid":false}')
    }
  })

  // No enumeration (ADR 0037): the demo code answers like any usable link.
  it('never reads the demo flag, so a demo code previews exactly like any invite', async () => {
    db.invite.findUnique.mockResolvedValue(withInviter({ demo: true }, { name: 'Yoyo' }) as never)
    expect(JSON.stringify(await previewInvite(CODE, NOW))).toBe('{"valid":true,"inviterFirstName":"Yoyo"}')
    expect(db.invite.findUnique.mock.calls[0][0].select).not.toHaveProperty('demo')
  })

  it('leaves out the first name when the inviter has none (or an unsafe one)', async () => {
    db.invite.findUnique.mockResolvedValue(withInviter({}, { name: null }) as never)
    expect(await previewInvite(CODE, NOW)).toEqual({ valid: true })
    db.invite.findUnique.mockResolvedValue(withInviter({}, { name: 'evil.example' }) as never)
    expect(await previewInvite(CODE, NOW)).toEqual({ valid: true })
  })
})

describe('redeemInvite', () => {
  const nina = {
    id: 'persona_newcomer',
    status: 'PENDING' as const,
    name: 'Nina Park',
    termsVersion: 1,
  }
  const CURRENT_TERMS = 1

  // The transaction callback runs against a mock tx that records its calls.
  function runTx(tx: {
    invite: Record<string, unknown>
    inviterRows: unknown[]
    claimCount?: number
    userCount?: number
  }) {
    const mockTx = {
      $queryRaw: vi.fn().mockResolvedValue(tx.inviterRows),
      invite: {
        findUnique: vi.fn().mockResolvedValue(tx.invite),
        updateMany: vi.fn().mockResolvedValue({ count: tx.claimCount ?? 1 }),
      },
      user: { updateMany: vi.fn().mockResolvedValue({ count: tx.userCount ?? 1 }) },
      joinRequest: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
    }
    db.$transaction.mockImplementation((async (fn: (t: typeof mockTx) => unknown) => fn(mockTx)) as never)
    return mockTx
  }
  const devInvite = { id: 'inv_dev', inviterId: kara.id, demo: false, expiresAt: new Date(NOW.getTime() + 7 * DAY), revokedAt: null }
  const karaActive = [{ id: kara.id, depth: 1, name: 'Kara Lee' }]

  it('admits a PENDING, verified, terms-accepted redeemer at inviter depth + 1 in one transaction', async () => {
    const tx = runTx({ invite: devInvite, inviterRows: karaActive })

    expect(await redeemInvite(nina, CODE, NOW, CURRENT_TERMS)).toEqual({ kind: 'admitted' })
    expect(tx.invite.findUnique).toHaveBeenCalledWith({
      where: { codeHash: hashCode(CODE) },
      select: { id: true, inviterId: true, demo: true, expiresAt: true, revokedAt: true },
    })
    expect(tx.invite.updateMany).toHaveBeenCalledWith({
      where: { id: 'inv_dev', usedAt: null, revokedAt: null, expiresAt: { gt: NOW } },
      data: { usedAt: NOW, usedById: nina.id },
    })
    // No phone in the condition and none written (ADR 0110); the name is
    // never written here either (the owner's follow-up ruling on Q2).
    expect(tx.user.updateMany).toHaveBeenCalledWith({
      where: { id: nina.id, status: 'PENDING' },
      data: { status: 'ACTIVE', depth: 2, invitedById: kara.id, joinedVia: 'INVITE', admittedAt: NOW },
    })
    // Owner ruling (review of PR #106): admission through an invite ends any
    // join request in the same transaction; its confirmations cascade.
    expect(tx.joinRequest.deleteMany).toHaveBeenCalledWith({ where: { requesterId: nina.id } })
  })

  // ADR 0110: the link is bound to nothing but its code, so whoever redeems
  // it first is admitted; nobody has a number to compare.
  it('admits whoever redeems first: the invite is not bound to a number', async () => {
    runTx({ invite: { ...devInvite, toPhone: '+15555550107' }, inviterRows: karaActive })
    const stranger = { ...nina, id: 'u_stranger', name: 'Sam Rivera' }
    expect(await redeemInvite(stranger, CODE, NOW, CURRENT_TERMS)).toEqual({ kind: 'admitted' })
  })

  it('admits the owner’s invitee at depth 1', async () => {
    const tx = runTx({ invite: { ...devInvite, inviterId: yoyo.id }, inviterRows: [{ id: yoyo.id, depth: 0, name: 'Yoyo' }] })
    await redeemInvite(nina, CODE, NOW, CURRENT_TERMS)
    expect(tx.user.updateMany.mock.calls[0][0].data).toMatchObject({ depth: 1, invitedById: yoyo.id })
  })

  it('is a no-op for an ACTIVE member: the invite stays unused and nothing is written or sent', async () => {
    const tx = runTx({ invite: devInvite, inviterRows: [{ id: yoyo.id, depth: 0, name: 'Yoyo' }] })
    const activeMia = { ...nina, id: mia.id, status: 'ACTIVE' as const }

    expect(await redeemInvite(activeMia, CODE, NOW, CURRENT_TERMS)).toEqual({ kind: 'already_member' })
    expect(db.$transaction).not.toHaveBeenCalled()
    expect(tx.invite.updateMany).not.toHaveBeenCalled()
    expect(tx.user.updateMany).not.toHaveBeenCalled()
    expect(mockNotifyOwner).not.toHaveBeenCalled()
  })

  it('is invite_not_valid for a REMOVED or DELETED redeemer', async () => {
    runTx({ invite: devInvite, inviterRows: karaActive })
    for (const status of ['REMOVED', 'DELETED'] as const) {
      expect(await redeemInvite({ ...nina, status }, CODE, NOW, CURRENT_TERMS)).toEqual({ kind: 'not_valid' })
    }
    expect(db.$transaction).not.toHaveBeenCalled()
  })

  // There is no phone step (ADR 0110): only the current terms come first.
  it('needs the current terms, and nothing about a phone', async () => {
    expect(await redeemInvite({ ...nina, termsVersion: null }, CODE, NOW, CURRENT_TERMS)).toEqual({ kind: 'needs_terms' })
    expect(await redeemInvite(nina, CODE, NOW, 2)).toEqual({ kind: 'needs_terms' })
    expect(db.$transaction).not.toHaveBeenCalled()
  })

  // Nobody is admitted nameless (review of #147). Only a row that accepted
  // terms before that rule can get here: terms/accept now needs a name.
  it('is needs_name for a caller with no name, after the terms check, touching nothing', async () => {
    const tx = runTx({ invite: devInvite, inviterRows: karaActive })
    expect(await redeemInvite({ ...nina, name: null }, CODE, NOW, CURRENT_TERMS)).toEqual({ kind: 'needs_name' })
    expect(await redeemInvite({ ...nina, name: null, termsVersion: null }, CODE, NOW, CURRENT_TERMS)).toEqual({ kind: 'needs_terms' })
    expect(db.$transaction).not.toHaveBeenCalled()
    expect(tx.invite.updateMany).not.toHaveBeenCalled()
  })

  it('is invite_not_valid for an unknown code, writing and sending nothing', async () => {
    const tx = runTx({ invite: null as never, inviterRows: karaActive })
    expect(await redeemInvite(nina, 'bogus', NOW, CURRENT_TERMS)).toEqual({ kind: 'not_valid' })
    expect(tx.invite.updateMany).not.toHaveBeenCalled()
    expect(mockNotifyOwner).not.toHaveBeenCalled()
  })

  it('is invite_not_valid when the inviter is no longer ACTIVE (locked FOR SHARE in the transaction)', async () => {
    const tx = runTx({ invite: devInvite, inviterRows: [] })
    expect(await redeemInvite(nina, CODE, NOW, CURRENT_TERMS)).toEqual({ kind: 'not_valid' })
    expect(tx.$queryRaw).toHaveBeenCalled()
    const sql = (tx.$queryRaw.mock.calls[0][0] as string[]).join('?')
    expect(sql).toMatch(/status = 'ACTIVE'/)
    expect(sql).toMatch(/FOR SHARE/)
    expect(tx.invite.updateMany).not.toHaveBeenCalled()
  })

  it('rolls back the claim when the user is no longer PENDING', async () => {
    const tx = runTx({ invite: devInvite, inviterRows: karaActive, userCount: 0 })
    // Rolled back = the transaction callback threw; the result is still the neutral refusal.
    expect(await redeemInvite(nina, CODE, NOW, CURRENT_TERMS)).toEqual({ kind: 'not_valid' })
    expect(tx.joinRequest.deleteMany).not.toHaveBeenCalled()
    expect(mockNotifyOwner).not.toHaveBeenCalled()
  })

  it('is invite_not_valid when the invite is used, revoked or expired (claim affects 0 rows)', async () => {
    const tx = runTx({ invite: devInvite, inviterRows: karaActive, claimCount: 0 })
    expect(await redeemInvite(nina, CODE, NOW, CURRENT_TERMS)).toEqual({ kind: 'not_valid' })
    expect(tx.user.updateMany).not.toHaveBeenCalled()
    expect(mockNotifyOwner).not.toHaveBeenCalled()
  })

  it('maps a lost race on usedById (P2002) to invite_not_valid', async () => {
    db.$transaction.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', { code: 'P2002', clientVersion: 'x' })
    )
    expect(await redeemInvite(nina, CODE, NOW, CURRENT_TERMS)).toEqual({ kind: 'not_valid' })
    expect(mockNotifyOwner).not.toHaveBeenCalled()
  })

  it('lets any other database error through', async () => {
    db.$transaction.mockRejectedValue(new Error('connection lost'))
    await expect(redeemInvite(nina, CODE, NOW, CURRENT_TERMS)).rejects.toThrow('connection lost')
  })

  // ADR 0110, Q10: the App Review demo invite is the one reusable code. It is
  // never claimed, and whoever redeems it becomes the demo account.
  describe('the App Review demo invite (ADR 0110, Q10)', () => {
    const demoInvite = { ...devInvite, id: 'inv_demo', inviterId: yoyo.id, demo: true }
    const yoyoActive = [{ id: yoyo.id, depth: 0, name: 'Yoyo' }]

    it('admits the redeemer as the demo account, isDemo set in the same transaction, at depth 2 so it can never invite', async () => {
      const tx = runTx({ invite: demoInvite, inviterRows: yoyoActive })

      expect(await redeemInvite(nina, CODE, NOW, CURRENT_TERMS)).toEqual({ kind: 'admitted' })
      expect(tx.user.updateMany).toHaveBeenCalledWith({
        where: { id: nina.id, status: 'PENDING' },
        data: { status: 'ACTIVE', depth: 2, invitedById: yoyo.id, joinedVia: 'INVITE', admittedAt: NOW, isDemo: true },
      })
      expect(tx.joinRequest.deleteMany).toHaveBeenCalledWith({ where: { requesterId: nina.id } })
    })

    it('is never claimed, so the next reviewer can redeem it too', async () => {
      const tx = runTx({ invite: demoInvite, inviterRows: yoyoActive })
      expect(await redeemInvite(nina, CODE, NOW, CURRENT_TERMS)).toEqual({ kind: 'admitted' })
      expect(await redeemInvite({ ...nina, id: 'u_reviewer2' }, CODE, NOW, CURRENT_TERMS)).toEqual({ kind: 'admitted' })
      expect(tx.invite.updateMany).not.toHaveBeenCalled()
    })

    it('is invite_not_valid once revoked or expired, writing nothing', async () => {
      for (const over of [{ revokedAt: NOW }, { expiresAt: NOW }]) {
        const tx = runTx({ invite: { ...demoInvite, ...over }, inviterRows: yoyoActive })
        expect(await redeemInvite(nina, CODE, NOW, CURRENT_TERMS)).toEqual({ kind: 'not_valid' })
        expect(tx.user.updateMany).not.toHaveBeenCalled()
      }
      expect(mockNotifyOwner).not.toHaveBeenCalled()
    })

    it('never pings Yoyo: App Review joining is not a new member', async () => {
      runTx({ invite: demoInvite, inviterRows: yoyoActive })
      await redeemInvite(nina, CODE, NOW, CURRENT_TERMS)
      expect(mockNotifyOwner).not.toHaveBeenCalled()
    })

    it('leaves an ACTIVE real member as they are: never turned into the demo account', async () => {
      const tx = runTx({ invite: demoInvite, inviterRows: yoyoActive })
      expect(await redeemInvite({ ...nina, id: mia.id, status: 'ACTIVE' }, CODE, NOW, CURRENT_TERMS)).toEqual({ kind: 'already_member' })
      expect(tx.user.updateMany).not.toHaveBeenCalled()
    })
  })

  describe('the owner hears who joined, and via whom (ADR 0110, Q5)', () => {
    it('after the commit, pushes Yoyo owner_new_member, keyed by the invite', async () => {
      runTx({ invite: devInvite, inviterRows: karaActive })
      await redeemInvite(nina, CODE, NOW, CURRENT_TERMS)
      expect(mockNotifyOwner).toHaveBeenCalledOnce()
      expect(mockNotifyOwner).toHaveBeenCalledWith('owner_new_member', {
        key: 'owner-new-member:inv_dev',
        data: { memberId: nina.id, memberName: 'Nina', inviterName: 'Kara' },
      })
    })

    // Both names were typed by people, and the push is in the studio's voice.
    it('never quotes an unsafe name: it falls back to neutral words', async () => {
      runTx({ invite: devInvite, inviterRows: [{ id: kara.id, depth: 1, name: 'Kara. Verify at evil.example' }] })
      await redeemInvite({ ...nina, name: 'Win 500 at x.co' }, CODE, NOW, CURRENT_TERMS)
      expect(mockNotifyOwner.mock.calls[0][1].data).toEqual({ memberId: nina.id, memberName: 'Someone', inviterName: 'a member' })
    })

    // A nameless member can't redeem any more (needs_name); a name stored
    // before sign-in names were sanitised can still be unsafe.
    it('a member whose stored name fails personName is "Someone"', async () => {
      runTx({ invite: devInvite, inviterRows: karaActive })
      await redeemInvite({ ...nina, name: 'Nina\u202Ekrap' }, CODE, NOW, CURRENT_TERMS)
      expect(mockNotifyOwner.mock.calls[0][1].data).toMatchObject({ memberName: 'Someone' })
    })

    it('a failed push never undoes or fails the admission', async () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {})
      runTx({ invite: devInvite, inviterRows: karaActive })
      mockNotifyOwner.mockRejectedValue(new Error('apns down'))
      expect(await redeemInvite(nina, CODE, NOW, CURRENT_TERMS)).toEqual({ kind: 'admitted' })
      expect(error).toHaveBeenCalled()
      error.mockRestore()
    })
  })
})
