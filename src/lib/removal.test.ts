import { describe, it, expect, vi, beforeEach } from 'vitest'
import { prisma } from '@/lib/db'
import { notify } from '@/lib/notify'
import { cancelForRemoval } from '@/lib/bookingService'
import { identityHmac } from '@/lib/blocklist'
import { blockEntriesFor, removeClient } from './removal'

vi.mock('@/lib/db', () => ({
  prisma: {
    $transaction: vi.fn(),
    $queryRaw: vi.fn(),
    settings: { upsert: vi.fn() },
    user: { findUnique: vi.fn(), update: vi.fn() },
    session: { deleteMany: vi.fn() },
    deviceToken: { deleteMany: vi.fn() },
    blockedIdentity: { createMany: vi.fn() },
  },
}))
vi.mock('@/lib/notify', () => ({ notify: vi.fn() }))
vi.mock('@/lib/bookingService', () => ({ cancelForRemoval: vi.fn() }))

const db = vi.mocked(prisma, true)
const AT = new Date('2026-12-01T15:00:00Z')

// `phone` is a legacy column value (ADR 0110): it must never become a block row.
const mia = {
  id: 'persona_l2',
  role: 'CLIENT',
  status: 'ACTIVE',
  name: 'Mia Chen',
  phone: '+15555550102',
  email: 'mia@example.com',
  isDemo: false,
  removedAt: null,
  invitedById: 'persona_l1',
  accounts: [
    { provider: 'google', providerAccountId: 'google-sub-mia', email: 'Mia.Chen@Gmail.com' },
    { provider: 'apple', providerAccountId: 'apple-sub-mia', email: 'relay@privaterelay.appleid.com' },
  ],
}

let committed: boolean
let sentBeforeCommit: boolean

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv('IDENTITY_HMAC_KEY', 'test-identity-key')
  committed = false
  sentBeforeCommit = false
  db.settings.upsert.mockResolvedValue({ timezone: 'America/New_York' } as never)
  db.$transaction.mockImplementation((async (fn: (tx: typeof prisma) => Promise<unknown>) => {
    const result = await fn(prisma)
    committed = true
    return result
  }) as never)
  db.$queryRaw.mockResolvedValue([] as never)
  db.user.findUnique.mockResolvedValue(mia as never)
  db.user.update.mockImplementation((async ({ data }: { data: Record<string, unknown> }) => ({ id: mia.id, ...data })) as never)
  db.session.deleteMany.mockResolvedValue({ count: 2 } as never)
  db.deviceToken.deleteMany.mockResolvedValue({ count: 1 } as never)
  db.blockedIdentity.createMany.mockResolvedValue({ count: 5 } as never)
  vi.mocked(cancelForRemoval).mockResolvedValue([{ id: 'bk_mia_plus3', date: '2026-12-04' }])
  vi.mocked(notify).mockImplementation((async () => {
    if (!committed) sentBeforeCommit = true
    return { status: 'sent', channels: ['sms'] }
  }) as never)
})

function lockQuery(): string {
  const [strings] = db.$queryRaw.mock.calls[0] as unknown as [TemplateStringsArray]
  return strings.join('?')
}

describe('blockEntriesFor', () => {
  beforeEach(() => vi.stubEnv('IDENTITY_HMAC_KEY', 'test-identity-key'))

  it('every account email and the profile email, and the Apple sub: HMACs only', () => {
    const entries = blockEntriesFor(mia)
    expect(entries).toEqual(
      expect.arrayContaining([
        { kind: 'email', valueHmac: identityHmac('email', 'mia@example.com') },
        { kind: 'email', valueHmac: identityHmac('email', 'mia.chen@gmail.com') },
        { kind: 'email', valueHmac: identityHmac('email', 'relay@privaterelay.appleid.com') },
        { kind: 'apple', valueHmac: identityHmac('apple', 'apple-sub-mia') },
      ]),
    )
    expect(entries).toHaveLength(4)
    expect(JSON.stringify(entries)).not.toMatch(/5555550102|mia@example|google-sub-mia/)
  })

  // Blocking covers the Apple sub and the email only (ADR 0110): a phone the
  // row still holds from before is never written as a block row.
  it('writes no phone entry, even for a row that still holds a phone', () => {
    expect(blockEntriesFor(mia).map((e) => e.kind)).not.toContain('phone')
  })

  // Sign in with Apple is the only provider (ADR 0110): a legacy Google
  // account row can never sign in again, so its sub is not blocked.
  it('writes no google entry for a legacy Google account', () => {
    expect(blockEntriesFor(mia).map((e) => e.kind)).not.toContain('google')
  })

  it('skips what is missing and never lists one identity twice', () => {
    const entries = blockEntriesFor({
      email: 'kara@example.com',
      accounts: [
        { provider: 'apple', providerAccountId: 'a1', email: 'KARA@example.com' },
        { provider: 'apple', providerAccountId: 'a1', email: null },
      ],
    })
    expect(entries).toEqual([
      { kind: 'email', valueHmac: identityHmac('email', 'kara@example.com') },
      { kind: 'apple', valueHmac: identityHmac('apple', 'a1') },
    ])
  })

  it('ignores a provider this build does not block by', () => {
    expect(blockEntriesFor({ email: null, accounts: [{ provider: 'github', providerAccountId: 'x', email: null }] })).toEqual([])
  })
})

describe('removeClient', () => {
  it("locks the client's row before reading it, so a booking of theirs can't slip in between", async () => {
    await removeClient('persona_l2', AT)
    expect(lockQuery()).toMatch(/FOR NO KEY UPDATE/)
    expect(db.$queryRaw.mock.calls[0]).toContain('persona_l2')
    expect(db.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(db.user.findUnique.mock.invocationCallOrder[0])
  })

  it('marks them REMOVED with removedAt, in the same transaction as everything else', async () => {
    const result = await removeClient('persona_l2', AT)
    expect(db.user.update).toHaveBeenCalledWith({
      where: { id: 'persona_l2' },
      data: { status: 'REMOVED', removedAt: AT },
    })
    expect(result).toEqual({
      ok: true,
      client: { id: 'persona_l2', status: 'REMOVED', removedAt: AT.toISOString() },
      cancelled: [{ id: 'bk_mia_plus3', date: '2026-12-04' }],
    })
  })

  it('cancels upcoming visits through the booking service, inside the transaction', async () => {
    await removeClient('persona_l2', AT)
    expect(cancelForRemoval).toHaveBeenCalledWith(prisma, { id: 'persona_l2', isDemo: false }, AT, 'America/New_York')
  })

  it('deletes every session and device token, so the removed member is signed out everywhere', async () => {
    await removeClient('persona_l2', AT)
    expect(db.session.deleteMany).toHaveBeenCalledWith({ where: { userId: 'persona_l2' } })
    expect(db.deviceToken.deleteMany).toHaveBeenCalledWith({ where: { userId: 'persona_l2' } })
  })

  it('writes the block rows with the name at removal, skipping rows that already exist', async () => {
    await removeClient('persona_l2', AT)
    const call = db.blockedIdentity.createMany.mock.calls[0][0] as { data: { kind: string; valueHmac: string; name: string }[]; skipDuplicates: boolean }
    expect(call.skipDuplicates).toBe(true)
    expect(call.data).toHaveLength(4)
    expect(call.data).toContainEqual({ kind: 'apple', valueHmac: identityHmac('apple', 'apple-sub-mia'), name: 'Mia Chen' })
    expect(call.data.map((e) => e.kind)).not.toContain('phone')
  })

  it("never reads the client's phone (ADR 0110)", async () => {
    await removeClient('persona_l2', AT)
    const { select } = db.user.findUnique.mock.calls[0][0] as { select: Record<string, unknown> }
    expect(select).not.toHaveProperty('phone')
  })

  it('sends the one neutral "account closed" text, keyed by the member, after the commit', async () => {
    await removeClient('persona_l2', AT)
    expect(notify).toHaveBeenCalledTimes(1)
    expect(notify).toHaveBeenCalledWith('persona_l2', 'removed', { key: 'removed:persona_l2', data: {} })
    expect(sentBeforeCommit).toBe(false)
  })

  it('touches no one else: not the inviter, not their invitees', async () => {
    await removeClient('persona_l2', AT)
    for (const call of db.user.update.mock.calls) expect(call[0]).toMatchObject({ where: { id: 'persona_l2' } })
    for (const m of [db.session.deleteMany, db.deviceToken.deleteMany]) {
      for (const call of m.mock.calls) expect(call[0]).toEqual({ where: { userId: 'persona_l2' } })
    }
  })

  it('the owner cannot remove herself: 400 cannot_remove_owner, nothing written', async () => {
    db.user.findUnique.mockResolvedValue({ ...mia, id: 'persona_owner', role: 'OWNER' } as never)
    const result = await removeClient('persona_owner', AT)
    expect(result).toMatchObject({ ok: false, status: 400, error: 'cannot_remove_owner' })
    expect(db.user.update).not.toHaveBeenCalled()
    expect(db.blockedIdentity.createMany).not.toHaveBeenCalled()
    expect(cancelForRemoval).not.toHaveBeenCalled()
    expect(notify).not.toHaveBeenCalled()
  })

  it.each([
    ['missing', null],
    ['a deleted account (nothing left to block)', { ...mia, status: 'DELETED' }],
    ['someone not admitted (a requester is declined, not removed)', { ...mia, status: 'PENDING' }],
    ['the App Review demo account (not a real client)', { ...mia, isDemo: true }],
  ])('%s is 404 not_found, nothing written', async (_name, row) => {
    db.user.findUnique.mockResolvedValue(row as never)
    const result = await removeClient('persona_x', AT)
    expect(result).toMatchObject({ ok: false, status: 404, error: 'not_found' })
    expect(db.user.update).not.toHaveBeenCalled()
    expect(notify).not.toHaveBeenCalled()
  })

  it('removing someone already removed is a 200 that changes and sends nothing (a retried tap)', async () => {
    const removedAt = new Date('2026-11-20T12:00:00Z')
    db.user.findUnique.mockResolvedValue({ ...mia, status: 'REMOVED', removedAt } as never)
    const result = await removeClient('persona_l2', AT)
    expect(result).toEqual({
      ok: true,
      client: { id: 'persona_l2', status: 'REMOVED', removedAt: removedAt.toISOString() },
      cancelled: [],
    })
    expect(db.user.update).not.toHaveBeenCalled()
    expect(db.blockedIdentity.createMany).not.toHaveBeenCalled()
    expect(notify).not.toHaveBeenCalled()
  })

  it('a failed text does not undo the removal', async () => {
    vi.mocked(notify).mockRejectedValue(new Error('twilio down'))
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const result = await removeClient('persona_l2', AT)
    expect(result).toMatchObject({ ok: true })
    spy.mockRestore()
  })
})
