import { describe, it, expect, vi, beforeEach } from 'vitest'
import { prisma } from '@/lib/db'
import { notifyOwner } from '@/lib/notify'
import { cancelForRemoval } from '@/lib/bookingService'
import { getProviders } from '@/lib/providers'
import { MAX_ATTEMPTS } from '@/lib/notices'
import { deleteAccount, revokeAppleTokens, TOMBSTONE } from './deletion'

// The transaction's real behaviour (tombstone row, freed day, untouched
// invitee and block list, writes racing it) is proven on Postgres in
// deletion.db.test.ts. Here: what is refused, what is wiped, and what happens
// after the commit.

vi.mock('@/lib/db', () => ({
  prisma: {
    $transaction: vi.fn(),
    $executeRaw: vi.fn(),
    $queryRaw: vi.fn(),
    settings: { upsert: vi.fn() },
    user: { findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    account: { deleteMany: vi.fn() },
    session: { deleteMany: vi.fn() },
    deviceToken: { deleteMany: vi.fn() },
    message: { deleteMany: vi.fn() },
    clientNote: { deleteMany: vi.fn() },
    joinRequest: { deleteMany: vi.fn() },
    joinConfirmation: { updateMany: vi.fn() },
    invite: { updateMany: vi.fn() },
    blockedIdentity: { deleteMany: vi.fn(), createMany: vi.fn() },
    notice: { create: vi.fn() },
  },
}))
vi.mock('@/lib/notify', () => ({ notifyOwner: vi.fn() }))
vi.mock('@/lib/bookingService', () => ({ cancelForRemoval: vi.fn() }))
vi.mock('@/lib/providers', () => ({ getProviders: vi.fn() }))

const db = vi.mocked(prisma, true)
const AT = new Date('2026-12-03T15:00:00Z')
const revoke = vi.fn()

const kara = {
  id: 'persona_l1',
  role: 'CLIENT',
  status: 'ACTIVE',
  name: 'Kara Lee',
  isDemo: false,
  accounts: [{ provider: 'apple', providerAccountId: '001234.kara.0042' }],
}
const KARA_SUB = '001234.kara.0042'

let committed: boolean
let afterCommit: string[]

beforeEach(() => {
  vi.resetAllMocks()
  committed = false
  afterCommit = []
  db.settings.upsert.mockResolvedValue({ timezone: 'America/New_York' } as never)
  db.$transaction.mockImplementation((async (fn: (tx: typeof prisma) => Promise<unknown>) => {
    const result = await fn(prisma)
    committed = true
    return result
  }) as never)
  db.$executeRaw.mockResolvedValue(0 as never)
  db.$queryRaw.mockResolvedValue([] as never)
  db.user.findUnique.mockResolvedValue(kara as never)
  for (const m of [db.account, db.session, db.deviceToken, db.message, db.clientNote, db.joinRequest]) {
    m.deleteMany.mockResolvedValue({ count: 1 } as never)
  }
  db.joinConfirmation.updateMany.mockResolvedValue({ count: 1 } as never)
  db.invite.updateMany.mockResolvedValue({ count: 1 } as never)
  db.notice.create.mockResolvedValue({} as never)
  vi.mocked(cancelForRemoval).mockResolvedValue([{ id: 'bk_kara_tomorrow', date: '2026-12-04' }])
  vi.mocked(getProviders).mockReturnValue({ appleRevoke: { revoke } } as never)
  revoke.mockResolvedValue({ ok: true })
  vi.mocked(notifyOwner).mockImplementation((async () => {
    afterCommit.push(committed ? 'notify' : 'notify-before-commit')
    return { status: 'sent', channels: ['push'] }
  }) as never)
})

const sqlOf = (mock: { mock: { calls: unknown[][] } }, i = 0) => (mock.mock.calls[i][0] as TemplateStringsArray).join('?')

describe('deleteAccount refusals', () => {
  it('refuses the owner: the studio would be ownerless for good (owner bootstrap is inert once an owner existed)', async () => {
    db.user.findUnique.mockResolvedValue({ ...kara, id: 'persona_owner', role: 'OWNER' } as never)

    await expect(deleteAccount('persona_owner', AT)).resolves.toMatchObject({ ok: false, status: 400, error: 'owner_cannot_delete' })
    expect(db.user.update).not.toHaveBeenCalled()
    expect(db.session.deleteMany).not.toHaveBeenCalled()
    expect(cancelForRemoval).not.toHaveBeenCalled()
  })

  it.each([null, { ...kara, status: 'DELETED' }])('is not_found for a user that is gone or already deleted (%#)', async (row) => {
    db.user.findUnique.mockResolvedValue(row as never)
    await expect(deleteAccount('persona_l1', AT)).resolves.toMatchObject({ ok: false, status: 404, error: 'not_found' })
    expect(db.user.update).not.toHaveBeenCalled()
  })
})

describe('deleteAccount: the tombstone (ADR 0040, 0105)', () => {
  it("takes only the user's row lock before reading: with no phone step there is no claim lock (ADR 0110)", async () => {
    await deleteAccount('persona_l1', AT)

    // The owner bootstrap locks the same row, so the two can't interleave
    // (ownerBootstrap.ts; the race is run in deletion.db.test.ts).
    expect(db.$executeRaw).not.toHaveBeenCalled()
    expect(sqlOf(db.$queryRaw)).toMatch(/FOR NO KEY UPDATE/)
    expect(db.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(db.user.findUnique.mock.invocationCallOrder[0])
  })

  it('wipes name, phone and email and marks the row DELETED, keeping depth, invitedById and history', async () => {
    await expect(deleteAccount('persona_l1', AT)).resolves.toMatchObject({ ok: true })

    expect(db.user.update).toHaveBeenCalledWith({ where: { id: 'persona_l1' }, data: TOMBSTONE })
    expect(TOMBSTONE).toEqual({
      status: 'DELETED',
      name: null,
      email: null,
      phone: null,
      phoneVerifiedAt: null,
      smsOptedOutAt: null,
    })
    // Nobody else's row is written: invitees keep invitedById, the inviter is untouched.
    expect(db.user.updateMany).not.toHaveBeenCalled()
  })

  it('deletes accounts, sessions, devices, messages, notes and her own join request; clears her vouch notes', async () => {
    await deleteAccount('persona_l1', AT)

    for (const m of [db.account, db.session, db.deviceToken]) {
      expect(m.deleteMany).toHaveBeenCalledWith({ where: { userId: 'persona_l1' } })
    }
    for (const m of [db.message, db.clientNote]) {
      expect(m.deleteMany).toHaveBeenCalledWith({ where: { clientId: 'persona_l1' } })
    }
    expect(db.joinRequest.deleteMany).toHaveBeenCalledWith({ where: { requesterId: 'persona_l1' } })
    expect(db.joinConfirmation.updateMany).toHaveBeenCalledWith({
      where: { memberId: 'persona_l1', note: { not: null } },
      data: { note: null },
    })
  })

  it('the invite she joined with stays used but no longer holds her number or points at her (review of PR #132)', async () => {
    await deleteAccount('persona_l1', AT)

    expect(db.invite.updateMany).toHaveBeenCalledWith({ where: { usedById: 'persona_l1' }, data: { toPhone: '', usedById: null } })
    expect(db.invite.updateMany.mock.invocationCallOrder[0]).toBeLessThan(db.user.update.mock.invocationCallOrder[0])
  })

  it('never touches the block list (ADR 0039)', async () => {
    await deleteAccount('persona_l1', AT)
    expect(db.blockedIdentity.deleteMany).not.toHaveBeenCalled()
    expect(db.blockedIdentity.createMany).not.toHaveBeenCalled()
  })

  it('cancels upcoming visits through bookingService (dayHold freed only there), by SYSTEM, inside the transaction', async () => {
    const result = await deleteAccount('persona_l1', AT)

    expect(cancelForRemoval).toHaveBeenCalledWith(prisma, { id: 'persona_l1', isDemo: false }, AT, 'America/New_York')
    expect(vi.mocked(cancelForRemoval).mock.invocationCallOrder[0]).toBeLessThan(db.user.update.mock.invocationCallOrder[0])
    expect(result).toMatchObject({ ok: true, cancelled: [{ id: 'bk_kara_tomorrow', date: '2026-12-04' }] })
  })

  it('tells Yoyo "Cancelled" for each cancelled visit, after the commit, with the name she knew', async () => {
    await deleteAccount('persona_l1', AT)

    expect(notifyOwner).toHaveBeenCalledWith('owner_booking_cancelled', {
      key: 'owner-booking-cancelled:bk_kara_tomorrow',
      data: { clientId: 'persona_l1', clientName: 'Kara Lee', date: '2026-12-04' },
    })
    expect(afterCommit).not.toContain('notify-before-commit')
  })

  it('is still deleted when telling Yoyo fails', async () => {
    vi.mocked(notifyOwner).mockRejectedValue(new Error('push down'))
    await expect(deleteAccount('persona_l1', AT)).resolves.toMatchObject({ ok: true })
  })
})

describe('deleteAccount and the Apple revoke (review of PR #132)', () => {
  it('never calls Apple itself: it says a revoke is due, and the route runs it after answering', async () => {
    await expect(deleteAccount('persona_l1', AT)).resolves.toMatchObject({ ok: true, appleRevokeDue: true })
    expect(revoke).not.toHaveBeenCalled()
    expect(db.notice.create).not.toHaveBeenCalled()
  })

  it('hands back her Apple sub, read before the Account row is deleted, so the revoke can check the code is hers (#175)', async () => {
    await expect(deleteAccount('persona_l1', AT)).resolves.toMatchObject({ ok: true, appleSub: KARA_SUB })
    expect(db.user.findUnique.mock.calls[0][0]).toMatchObject({
      select: { accounts: { select: { provider: true, providerAccountId: true } } },
    })
    expect(revoke).not.toHaveBeenCalled()
    expect(db.notice.create).not.toHaveBeenCalled()
  })

  it('no revoke is due for someone with no Apple sign-in', async () => {
    db.user.findUnique.mockResolvedValue({ ...kara, accounts: [{ provider: 'google', providerAccountId: 'g-1' }] } as never)
    await expect(deleteAccount('persona_l1', AT)).resolves.toMatchObject({ ok: true, appleRevokeDue: false, appleSub: null })
  })
})

describe('revokeAppleTokens (ADR 0041, 0105)', () => {
  it('revokes with the fresh authorization code and records it as sent', async () => {
    await expect(revokeAppleTokens('persona_l1', AT, 'c-123', KARA_SUB)).resolves.toBe('revoked')

    // With her Apple sub: the provider revokes only a grant that is hers (#175).
    expect(revoke).toHaveBeenCalledWith('c-123', AT, KARA_SUB)
    expect(db.notice.create).toHaveBeenCalledWith({
      data: { key: 'apple-revoke:persona_l1', channel: 'apple', status: 'sent', attempts: 1, sentAt: AT, lastError: null },
    })
  })

  it('records a failure with its code, as spent: the code is single-use, so it must never look retryable', async () => {
    revoke.mockResolvedValue({ ok: false, error: 'token_invalid_grant' })

    await expect(revokeAppleTokens('persona_l1', AT, 'c-123', KARA_SUB)).resolves.toBe('failed')
    expect(db.notice.create).toHaveBeenCalledWith({
      data: {
        key: 'apple-revoke:persona_l1',
        channel: 'apple',
        status: 'failed',
        attempts: MAX_ATTEMPTS,
        sentAt: null,
        lastError: 'token_invalid_grant',
      },
    })
  })

  it.each(['sub_mismatch', 'id_token_missing', 'id_token_invalid'])(
    'a code that is not provably hers (%s) is recorded where no_code is, as failed and spent; the deletion already stands (#175)',
    async (error) => {
      revoke.mockResolvedValue({ ok: false, error })
      const logged = vi.spyOn(console, 'error').mockImplementation(() => {})

      await expect(revokeAppleTokens('persona_l1', AT, 'c-123', KARA_SUB)).resolves.toBe('failed')
      expect(db.notice.create).toHaveBeenCalledWith({
        data: { key: 'apple-revoke:persona_l1', channel: 'apple', status: 'failed', attempts: MAX_ATTEMPTS, sentAt: null, lastError: error },
      })
      // The log names the outcome only: never the sub, the code or a token.
      const lines = logged.mock.calls.flat().map(String).join('\n')
      expect(lines).toContain(error)
      expect(lines).not.toContain(KARA_SUB)
      expect(lines).not.toContain('c-123')
      logged.mockRestore()
    }
  )

  it('a revoke that throws is recorded as failed too', async () => {
    revoke.mockRejectedValue(new Error('boom'))
    await expect(revokeAppleTokens('persona_l1', AT, 'c-123', KARA_SUB)).resolves.toBe('failed')
    expect(db.notice.create.mock.calls[0][0]).toMatchObject({ data: { status: 'failed', lastError: 'error' } })
  })

  it('no code (the website, best effort) is recorded as failed no_code, without calling Apple', async () => {
    await expect(revokeAppleTokens('persona_l1', AT, null, KARA_SUB)).resolves.toBe('failed')
    expect(revoke).not.toHaveBeenCalled()
    expect(db.notice.create.mock.calls[0][0]).toMatchObject({ data: { status: 'failed', lastError: 'no_code' } })
  })

  it('a ledger write that fails is logged, never thrown (it runs in after())', async () => {
    db.notice.create.mockRejectedValue(new Error('db hiccup'))
    await expect(revokeAppleTokens('persona_l1', AT, 'c-123', KARA_SUB)).resolves.toBe('revoked')
  })
})
