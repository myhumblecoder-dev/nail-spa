import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db'
import { notify } from '@/lib/notify'
import { getSettings } from '@/lib/settings'
import { findBlocked } from '@/lib/blocklist'
import { hashCode } from '@/lib/codes'
import {
  createInvite,
  inviteListState,
  listInvites,
  parseInviteBody,
  previewInvite,
  redeemInvite,
  revokeInvite,
  sendInviteText,
} from './invites'

vi.mock('@/lib/db', () => ({
  prisma: {
    $transaction: vi.fn(),
    user: { findUnique: vi.fn() },
    invite: { create: vi.fn(), findUnique: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), updateMany: vi.fn() },
  },
}))
vi.mock('@/lib/notify', () => ({ notify: vi.fn() }))
vi.mock('@/lib/settings', () => ({ getSettings: vi.fn() }))
vi.mock('@/lib/blocklist', () => ({
  candidatesFor: vi.fn(({ phone }: { phone: string }) => [{ kind: 'phone', valueHmac: `hmac:${phone}` }]),
  findBlocked: vi.fn(),
}))
vi.mock('@/lib/codes', async (orig) => ({
  ...(await orig<typeof import('@/lib/codes')>()),
  newCode: vi.fn(() => 'CODE0000000000000000AA'),
}))

const db = vi.mocked(prisma, true)
const mockNotify = vi.mocked(notify)
const mockFindBlocked = vi.mocked(findBlocked)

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
  toPhone: '+15555550107',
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
  mockFindBlocked.mockResolvedValue([])
  db.user.findUnique.mockResolvedValue(null)
  db.invite.create.mockImplementation((async ({ data }: { data: Record<string, unknown> }) => ({
    ...inviteRow(),
    ...data,
  })) as never)
  mockNotify.mockResolvedValue({ status: 'sent', channels: ['sms'] })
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
  it('accepts a name and a US mobile, normalised', () => {
    expect(parseInviteBody({ name: '  Lee   Wong ', phone: '(555) 555-0107' })).toEqual({
      ok: true,
      name: 'Lee Wong',
      phone: '+15555550107',
    })
  })

  it('needs a phone: an email-only invite is phone_required', () => {
    expect(parseInviteBody({ name: 'Lee', email: 'lee@example.com' })).toEqual({ ok: false, error: 'phone_required' })
    expect(parseInviteBody({ name: 'Lee', phone: '  ' })).toEqual({ ok: false, error: 'phone_required' })
    expect(parseInviteBody(null)).toEqual({ ok: false, error: 'phone_required' })
  })

  it('refuses a number that is not a US mobile', () => {
    for (const phone of ['12345', '+447700900123', 42]) {
      expect(parseInviteBody({ name: 'Lee Wong', phone })).toEqual({ ok: false, error: 'bad_phone' })
    }
  })

  // The invitee name is stored, listed and may be quoted back in texts, so it
  // follows the shared text-safe rule (src/lib/personName.ts).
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
  })
})

describe('createInvite', () => {
  const lee = { name: 'Lee Wong', phone: '+15555550107' }
  const leeText = { inviteId: 'inv_1', phone: '+15555550107', inviterName: 'Kara', expiresOn: '2026-12-08', code: CODE }

  it('stores only the hash of the code, expires after inviteTtlDays, and hands back the text to send', async () => {
    const result = await createInvite(kara, lee, NOW)

    expect(result).toEqual({ ok: true, invite: expect.objectContaining({ id: 'inv_1' }), link: `nailspa://i/${CODE}`, text: leeText })
    const data = db.invite.create.mock.calls[0][0].data as Record<string, unknown>
    expect(data).toEqual({
      codeHash: hashCode(CODE),
      inviterId: kara.id,
      inviteeName: 'Lee Wong',
      toPhone: '+15555550107',
      expiresAt: new Date(NOW.getTime() + 7 * DAY),
      createdAt: NOW,
    })
    expect(JSON.stringify(data)).not.toContain(CODE)
  })

  // Timing (review of PR #106): whether the number is a member's must not
  // change the work done before the response, so create never looks it up
  // and never sends; sendInviteText does both, after the response.
  it('neither looks the number up nor sends: the same work for every number', async () => {
    await createInvite(kara, lee, NOW)
    expect(db.user.findUnique).not.toHaveBeenCalled()
    expect(mockFindBlocked).not.toHaveBeenCalled()
    expect(mockNotify).not.toHaveBeenCalled()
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

  it('never quotes an unsafe stored inviter name in the text', async () => {
    const result = await createInvite({ ...kara, name: 'Kara. Verify at evil.example' }, lee, NOW)
    expect(result).toMatchObject({ text: { inviterName: 'A friend' } })
  })
})

describe('sendInviteText', () => {
  const text = { inviteId: 'inv_1', phone: '+15555550107', inviterName: 'Kara', expiresOn: '2026-12-08', code: CODE }

  it('texts the link to a new number with key invite:<id>', async () => {
    await sendInviteText(text)
    expect(mockNotify).toHaveBeenCalledWith({ phone: '+15555550107' }, 'invite', {
      key: 'invite:inv_1',
      data: { inviterName: 'Kara', expiresOn: '2026-12-08', code: CODE },
    })
  })

  it("sends nothing to a member's number (ADR 0037)", async () => {
    db.user.findUnique.mockResolvedValue({ status: 'ACTIVE' } as never)
    await sendInviteText({ ...text, phone: '+15555550102' })
    expect(db.user.findUnique).toHaveBeenCalledWith({ where: { phone: '+15555550102' }, select: { status: true } })
    expect(mockNotify).not.toHaveBeenCalled()
  })

  it('sends nothing to a removed member or a blocked number (ADR 0090)', async () => {
    db.user.findUnique.mockResolvedValue({ status: 'REMOVED' } as never)
    await sendInviteText(text)
    db.user.findUnique.mockResolvedValue(null)
    mockFindBlocked.mockResolvedValue([{ kind: 'phone', valueHmac: 'hmac:+15555550107' }])
    await sendInviteText(text)
    expect(mockNotify).not.toHaveBeenCalled()
  })

  it('texts a signed-up but not yet admitted (PENDING) person', async () => {
    db.user.findUnique.mockResolvedValue({ status: 'PENDING' } as never)
    await sendInviteText(text)
    expect(mockNotify).toHaveBeenCalledOnce()
  })

  it('logs and swallows a failed send: it runs after the response', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    mockNotify.mockRejectedValue(new Error('provider down'))
    await expect(sendInviteText(text)).resolves.toBeUndefined()
    expect(error).toHaveBeenCalled()
    error.mockRestore()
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
    phone: '+15555550104',
    phoneVerifiedAt: new Date('2026-12-01T14:00:00Z'),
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
  const toNina = { id: 'inv_dev', toPhone: '+15555550104', inviterId: kara.id }
  const karaActive = [{ id: kara.id, depth: 1 }]

  it('admits a PENDING, verified, terms-accepted redeemer at inviter depth + 1 in one transaction', async () => {
    const tx = runTx({ invite: toNina, inviterRows: karaActive })

    expect(await redeemInvite(nina, CODE, NOW, CURRENT_TERMS)).toEqual({ kind: 'admitted' })
    expect(tx.invite.findUnique).toHaveBeenCalledWith({
      where: { codeHash: hashCode(CODE) },
      select: { id: true, toPhone: true, inviterId: true },
    })
    expect(tx.invite.updateMany).toHaveBeenCalledWith({
      where: { id: 'inv_dev', usedAt: null, revokedAt: null, expiresAt: { gt: NOW } },
      data: { usedAt: NOW, usedById: nina.id },
    })
    expect(tx.user.updateMany).toHaveBeenCalledWith({
      where: { id: nina.id, status: 'PENDING', phone: '+15555550104', phoneVerifiedAt: { not: null } },
      data: { status: 'ACTIVE', depth: 2, invitedById: kara.id, joinedVia: 'INVITE', admittedAt: NOW },
    })
    // Owner ruling (review of PR #106): admission through an invite ends any
    // join request in the same transaction; its confirmations cascade.
    expect(tx.joinRequest.deleteMany).toHaveBeenCalledWith({ where: { requesterId: nina.id } })
  })

  it('admits the owner’s invitee at depth 1', async () => {
    const tx = runTx({ invite: { ...toNina, inviterId: yoyo.id }, inviterRows: [{ id: yoyo.id, depth: 0 }] })
    await redeemInvite(nina, CODE, NOW, CURRENT_TERMS)
    expect(tx.user.updateMany.mock.calls[0][0].data).toMatchObject({ depth: 1, invitedById: yoyo.id })
  })

  it('is a no-op for an ACTIVE member: the invite stays unused and nothing is written', async () => {
    const tx = runTx({ invite: { ...toNina, toPhone: '+15555550102' }, inviterRows: [{ id: yoyo.id, depth: 0 }] })
    const activeMia = { ...nina, id: mia.id, status: 'ACTIVE' as const, phone: '+15555550102' }

    expect(await redeemInvite(activeMia, CODE, NOW, CURRENT_TERMS)).toEqual({ kind: 'already_member' })
    expect(db.$transaction).not.toHaveBeenCalled()
    expect(tx.invite.updateMany).not.toHaveBeenCalled()
    expect(tx.user.updateMany).not.toHaveBeenCalled()
  })

  it('is invite_not_valid for a REMOVED or DELETED redeemer', async () => {
    runTx({ invite: toNina, inviterRows: karaActive })
    for (const status of ['REMOVED', 'DELETED'] as const) {
      expect(await redeemInvite({ ...nina, status }, CODE, NOW, CURRENT_TERMS)).toEqual({ kind: 'not_valid' })
    }
    expect(db.$transaction).not.toHaveBeenCalled()
  })

  it('needs a verified phone, then the current terms', async () => {
    expect(await redeemInvite({ ...nina, phoneVerifiedAt: null }, CODE, NOW, CURRENT_TERMS)).toEqual({ kind: 'needs_phone' })
    expect(await redeemInvite({ ...nina, termsVersion: null }, CODE, NOW, CURRENT_TERMS)).toEqual({ kind: 'needs_terms' })
    expect(await redeemInvite(nina, CODE, NOW, 2)).toEqual({ kind: 'needs_terms' })
    expect(db.$transaction).not.toHaveBeenCalled()
  })

  it('is invite_not_valid for an unknown code, writing nothing', async () => {
    const tx = runTx({ invite: null as never, inviterRows: karaActive })
    expect(await redeemInvite(nina, 'bogus', NOW, CURRENT_TERMS)).toEqual({ kind: 'not_valid' })
    expect(tx.invite.updateMany).not.toHaveBeenCalled()
  })

  it('is invite_not_valid for a forwarded link (sent to another number), writing nothing', async () => {
    const tx = runTx({ invite: toNina, inviterRows: karaActive })
    expect(await redeemInvite({ ...nina, phone: '+15555550109' }, CODE, NOW, CURRENT_TERMS)).toEqual({ kind: 'not_valid' })
    expect(tx.invite.updateMany).not.toHaveBeenCalled()
  })

  it('is invite_not_valid when the inviter is no longer ACTIVE (locked FOR SHARE in the transaction)', async () => {
    const tx = runTx({ invite: toNina, inviterRows: [] })
    expect(await redeemInvite(nina, CODE, NOW, CURRENT_TERMS)).toEqual({ kind: 'not_valid' })
    expect(tx.$queryRaw).toHaveBeenCalled()
    const sql = (tx.$queryRaw.mock.calls[0][0] as string[]).join('?')
    expect(sql).toMatch(/status = 'ACTIVE'/)
    expect(sql).toMatch(/FOR SHARE/)
    expect(tx.invite.updateMany).not.toHaveBeenCalled()
  })

  it('rolls back the claim when the user is no longer PENDING', async () => {
    const tx = runTx({ invite: toNina, inviterRows: karaActive, userCount: 0 })
    // Rolled back = the transaction callback threw; the result is still the neutral refusal.
    expect(await redeemInvite(nina, CODE, NOW, CURRENT_TERMS)).toEqual({ kind: 'not_valid' })
    expect(tx.joinRequest.deleteMany).not.toHaveBeenCalled()
  })

  it('is invite_not_valid when the invite is used, revoked or expired (claim affects 0 rows)', async () => {
    const tx = runTx({ invite: toNina, inviterRows: karaActive, claimCount: 0 })
    expect(await redeemInvite(nina, CODE, NOW, CURRENT_TERMS)).toEqual({ kind: 'not_valid' })
    expect(tx.user.updateMany).not.toHaveBeenCalled()
  })

  it('maps a lost race on usedById (P2002) to invite_not_valid', async () => {
    db.$transaction.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', { code: 'P2002', clientVersion: 'x' })
    )
    expect(await redeemInvite(nina, CODE, NOW, CURRENT_TERMS)).toEqual({ kind: 'not_valid' })
  })

  it('lets any other database error through', async () => {
    db.$transaction.mockRejectedValue(new Error('connection lost'))
    await expect(redeemInvite(nina, CODE, NOW, CURRENT_TERMS)).rejects.toThrow('connection lost')
  })
})
