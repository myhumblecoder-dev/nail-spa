import { describe, it, expect, vi, beforeEach } from 'vitest'
import { prisma } from '@/lib/db'
import { hashCode } from '@/lib/codes'
import { getSettings } from '@/lib/settings'
import { cancelForRemoval } from '@/lib/bookingService'
import { identityHmac } from '@/lib/blocklist'
import {
  DEMO_INVITE_DAYS,
  demoBlockKey,
  demoInviteTarget,
  endDemoSessions,
  parseDemoInviteArgs,
  provisionDemoInvite,
  removeDemoAccounts,
  revokeDemoInvites,
} from './demoInvite'

vi.mock('@/lib/db', () => ({
  prisma: {
    $transaction: vi.fn(),
    invite: { updateMany: vi.fn() },
    session: { deleteMany: vi.fn() },
    deviceToken: { deleteMany: vi.fn() },
  },
}))
vi.mock('@/lib/settings', () => ({ getSettings: vi.fn() }))
vi.mock('@/lib/bookingService', () => ({ cancelForRemoval: vi.fn() }))
vi.mock('@/lib/codes', async (orig) => ({
  ...(await orig<typeof import('@/lib/codes')>()),
  newCode: vi.fn(() => 'DEMOCODE00000000000000'),
}))

const db = vi.mocked(prisma, true)
const NOW = new Date('2026-12-05T15:00:00Z')
const DAY = 24 * 60 * 60 * 1000

describe('parseDemoInviteArgs', () => {
  it('defaults to a fresh demo invite for 30 days, local databases refused', () => {
    expect(parseDemoInviteArgs([])).toEqual({
      ok: true,
      allowLocal: false,
      revoke: false,
      endSessions: false,
      removeDemoAccounts: false,
      days: DEMO_INVITE_DAYS,
    })
    expect(DEMO_INVITE_DAYS).toBe(30)
  })

  it('reads --allow-local, --revoke and --days N', () => {
    expect(parseDemoInviteArgs(['--allow-local', '--days', '14'])).toEqual({
      ok: true,
      allowLocal: true,
      revoke: false,
      endSessions: false,
      removeDemoAccounts: false,
      days: 14,
    })
    expect(parseDemoInviteArgs(['--revoke'])).toMatchObject({ ok: true, revoke: true, endSessions: false })
  })

  // Issue #160: a leaked code's accounts can be signed out without the database.
  it('reads --end-sessions with --revoke, in either order', () => {
    expect(parseDemoInviteArgs(['--revoke', '--end-sessions'])).toMatchObject({ ok: true, revoke: true, endSessions: true })
    expect(parseDemoInviteArgs(['--end-sessions', '--allow-local', '--revoke'])).toMatchObject({
      ok: true,
      revoke: true,
      endSessions: true,
      allowLocal: true,
    })
  })

  // Ending sessions while printing a fresh code would sign the reviewers out
  // and let them straight back in: it goes only with closing the door.
  it('refuses --end-sessions without --revoke', () => {
    expect(parseDemoInviteArgs(['--end-sessions'])).toMatchObject({ ok: false, error: expect.stringContaining('--revoke') })
    expect(parseDemoInviteArgs(['--end-sessions', '--days', '7'])).toMatchObject({ ok: false })
  })

  // Issue #168: a leaked code's accounts can be shut out for good.
  it('reads --remove-demo-accounts with --revoke, in either order', () => {
    expect(parseDemoInviteArgs(['--revoke', '--remove-demo-accounts'])).toMatchObject({
      ok: true,
      revoke: true,
      removeDemoAccounts: true,
    })
    expect(parseDemoInviteArgs(['--remove-demo-accounts', '--allow-local', '--revoke'])).toMatchObject({
      ok: true,
      revoke: true,
      removeDemoAccounts: true,
      allowLocal: true,
    })
  })

  // Removing the demo accounts while printing a fresh code would hand the
  // next reviewer a door into nothing but a new account: it is a leak
  // response, and goes only with closing the door.
  it('refuses --remove-demo-accounts without --revoke', () => {
    expect(parseDemoInviteArgs(['--remove-demo-accounts'])).toMatchObject({ ok: false, error: expect.stringContaining('--revoke') })
    expect(parseDemoInviteArgs(['--remove-demo-accounts', '--days', '7'])).toMatchObject({ ok: false })
  })

  it.each([['--days'], ['--days', '0'], ['--days', '91'], ['--days', '2.5'], ['--days', 'ten'], ['--force'], ['prod']])(
    'refuses %s',
    (...argv) => {
      expect(parseDemoInviteArgs(argv)).toMatchObject({ ok: false })
    }
  )
})

describe('demoInviteTarget', () => {
  const NEON = 'postgresql://u:secret@ep-cool-123.us-east-2.aws.neon.tech/neondb?sslmode=require'

  it('accepts a remote database and names its host, never the password', () => {
    expect(demoInviteTarget(NEON, false)).toEqual({ ok: true, host: 'ep-cool-123.us-east-2.aws.neon.tech', local: false })
  })

  // The usual slip: the owner forgets the inline DATABASE_URL, .env.local's
  // local one is used, and she pastes a code that works nowhere.
  it.each([
    'postgresql://postgres:postgres@localhost:5433/nail_spa',
    'postgresql://postgres@127.0.0.1:5433/nail_spa',
    'postgresql://postgres@[::1]:5433/nail_spa',
    'postgresql://postgres@0.0.0.0:5433/nail_spa',
    'postgresql://postgres@db.localhost:5433/nail_spa',
  ])('refuses the local %s without --allow-local', (url) => {
    const result = demoInviteTarget(url, false)
    expect(result).toMatchObject({ ok: false })
    expect(JSON.stringify(result)).toContain('--allow-local')
  })

  it('takes a local database with --allow-local, for trying it out', () => {
    expect(demoInviteTarget('postgresql://postgres@localhost:5433/nail_spa_s8', true)).toEqual({ ok: true, host: 'localhost', local: true })
  })

  it('refuses a missing or unreadable DATABASE_URL either way', () => {
    for (const url of [undefined, '', 'not a url']) {
      expect(demoInviteTarget(url, true)).toMatchObject({ ok: false })
    }
  })
})

// The block list is an HMAC under IDENTITY_HMAC_KEY (ADR 0039). The script
// loads .env.local before it runs, so against production a forgotten inline
// key would hash under the local one and block nothing that production checks.
describe('demoBlockKey (issue #168)', () => {
  it('a local database may use the key from .env.local', () => {
    expect(demoBlockKey({ local: true, inlineKey: undefined, loadedKey: 'dev-key' })).toEqual({ ok: true })
  })

  it('a remote database needs the key given inline, not one read from a file', () => {
    const result = demoBlockKey({ local: false, inlineKey: undefined, loadedKey: 'dev-key' })
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining('IDENTITY_HMAC_KEY') })
    expect(demoBlockKey({ local: false, inlineKey: 'prod-key', loadedKey: 'prod-key' })).toEqual({ ok: true })
  })

  it('refuses with no key at all, and never prints a key', () => {
    for (const local of [true, false]) {
      expect(demoBlockKey({ local, inlineKey: '', loadedKey: '' })).toMatchObject({ ok: false })
    }
    expect(JSON.stringify(demoBlockKey({ local: false, inlineKey: undefined, loadedKey: 'dev-key-secret' }))).not.toContain(
      'dev-key-secret'
    )
  })
})

describe('provisionDemoInvite', () => {
  function runTx(owner: { id: string } | null, revoked = 1) {
    const tx = {
      user: { findFirst: vi.fn().mockResolvedValue(owner) },
      invite: {
        updateMany: vi.fn().mockResolvedValue({ count: revoked }),
        create: vi.fn().mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ id: 'inv_demo_new', ...data })),
      },
    }
    db.$transaction.mockImplementation((async (fn: (t: typeof tx) => unknown) => fn(tx)) as never)
    return tx
  }

  beforeEach(() => vi.resetAllMocks())

  it("revokes the live demo invites, and only those, then creates a fresh one from Yoyo, in one transaction", async () => {
    const tx = runTx({ id: 'persona_owner' }, 2)

    const result = await provisionDemoInvite(NOW, 30)

    expect(result).toEqual({ code: 'DEMOCODE00000000000000', expiresAt: new Date(NOW.getTime() + 30 * DAY), revoked: 2 })
    expect(tx.user.findFirst).toHaveBeenCalledWith({ where: { role: 'OWNER', status: 'ACTIVE' }, select: { id: true } })
    // The only write to existing rows: demo invites not yet revoked. No other
    // invite, and no user, is touched.
    expect(tx.invite.updateMany).toHaveBeenCalledOnce()
    expect(tx.invite.updateMany).toHaveBeenCalledWith({ where: { demo: true, revokedAt: null }, data: { revokedAt: NOW } })
    expect(tx.invite.create).toHaveBeenCalledWith({
      data: {
        codeHash: hashCode('DEMOCODE00000000000000'),
        inviterId: 'persona_owner',
        inviteeName: 'App Review',
        toPhone: '',
        demo: true,
        expiresAt: new Date(NOW.getTime() + 30 * DAY),
        createdAt: NOW,
      },
    })
  })

  it('refuses when there is no owner yet, writing nothing', async () => {
    const tx = runTx(null)
    await expect(provisionDemoInvite(NOW, 30)).rejects.toThrow(/no active owner/i)
    expect(tx.invite.updateMany).not.toHaveBeenCalled()
    expect(tx.invite.create).not.toHaveBeenCalled()
  })
})

describe('revokeDemoInvites', () => {
  beforeEach(() => vi.resetAllMocks())

  it('revokes every live demo invite and nothing else', async () => {
    db.invite.updateMany.mockResolvedValue({ count: 1 } as never)
    expect(await revokeDemoInvites(NOW)).toBe(1)
    expect(db.invite.updateMany).toHaveBeenCalledWith({ where: { demo: true, revokedAt: null }, data: { revokedAt: NOW } })
  })
})

describe('endDemoSessions (issue #160)', () => {
  beforeEach(() => vi.resetAllMocks())

  it("deletes the sessions and device tokens of demo accounts only, in one transaction", async () => {
    const tx = {
      session: { deleteMany: vi.fn().mockResolvedValue({ count: 3 }) },
      deviceToken: { deleteMany: vi.fn().mockResolvedValue({ count: 2 }) },
    }
    db.$transaction.mockImplementation((async (fn: (t: typeof tx) => unknown) => fn(tx)) as never)

    expect(await endDemoSessions()).toEqual({ sessions: 3, devices: 2 })
    // The only filter is the demo flag on the owning user: never a role, a
    // status or a list of ids that could widen to a real member.
    expect(tx.session.deleteMany).toHaveBeenCalledExactlyOnceWith({ where: { user: { isDemo: true } } })
    expect(tx.deviceToken.deleteMany).toHaveBeenCalledExactlyOnceWith({ where: { user: { isDemo: true } } })
    expect(db.session.deleteMany).not.toHaveBeenCalled()
    expect(db.deviceToken.deleteMany).not.toHaveBeenCalled()
  })
})

describe('removeDemoAccounts (issue #168)', () => {
  const reviewer = {
    id: 'persona_demo',
    name: 'Avery Reviewer',
    email: 'avery@privaterelay.appleid.com',
    removedAt: null,
    accounts: [{ provider: 'apple', providerAccountId: '001.reviewer', email: 'avery@privaterelay.appleid.com' }],
  }
  const second = { id: 'u_demo_2', name: null, email: null, removedAt: null, accounts: [{ provider: 'apple', providerAccountId: '002.leaker', email: null }] }

  function runTx(users: (typeof reviewer | typeof second)[]) {
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      user: {
        findMany: vi.fn().mockResolvedValue(users),
        updateMany: vi.fn().mockResolvedValue({ count: users.length }),
      },
      session: { deleteMany: vi.fn().mockResolvedValue({ count: 3 }) },
      deviceToken: { deleteMany: vi.fn().mockResolvedValue({ count: 2 }) },
      blockedIdentity: { createMany: vi.fn().mockResolvedValue({ count: 3 }) },
    }
    db.$transaction.mockImplementation((async (fn: (t: typeof tx) => unknown) => fn(tx)) as never)
    return tx
  }

  beforeEach(() => {
    vi.resetAllMocks()
    vi.stubEnv('IDENTITY_HMAC_KEY', 'test-identity-key')
    vi.mocked(getSettings).mockResolvedValue({ timezone: 'America/New_York' } as never)
    vi.mocked(cancelForRemoval).mockResolvedValue([])
  })

  it('removes every live demo account, as removal does, in one transaction, and never anyone else', async () => {
    const tx = runTx([reviewer, second])
    vi.mocked(cancelForRemoval).mockResolvedValueOnce([{ id: 'bk_1', date: '2026-12-08' }])

    expect(await removeDemoAccounts(NOW)).toEqual({ accounts: 2, cancelled: 1, sessions: 3, devices: 2 })

    // Only demo users not already removed or deleted; isDemo is in every
    // filter that selects or writes a user.
    expect(tx.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { isDemo: true, status: { in: ['ACTIVE', 'PENDING'] } }, orderBy: { id: 'asc' } })
    )
    // Every demo account's row lock (the one their bookings take), taken
    // before they are read, so a booking or a self-deletion can't commit in
    // between.
    expect(tx.$queryRaw).toHaveBeenCalledOnce()
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(tx.user.findMany.mock.invocationCallOrder[0])
    expect(tx.$queryRaw.mock.calls[0][0].join('?')).toMatch(/WHERE "isDemo" = true .*FOR NO KEY UPDATE/)
    expect(cancelForRemoval).toHaveBeenCalledWith(tx, { id: 'persona_demo', isDemo: true }, NOW, 'America/New_York')
    expect(cancelForRemoval).toHaveBeenCalledWith(tx, { id: 'u_demo_2', isDemo: true }, NOW, 'America/New_York')
    expect(tx.user.updateMany).toHaveBeenCalledExactlyOnceWith({
      where: { id: { in: ['persona_demo', 'u_demo_2'] }, isDemo: true, status: { in: ['ACTIVE', 'PENDING'] } },
      data: { status: 'REMOVED', removedAt: NOW },
    })
    expect(tx.session.deleteMany).toHaveBeenCalledExactlyOnceWith({ where: { user: { isDemo: true } } })
    expect(tx.deviceToken.deleteMany).toHaveBeenCalledExactlyOnceWith({ where: { user: { isDemo: true } } })
    // Nothing outside the transaction.
    expect(db.session.deleteMany).not.toHaveBeenCalled()
    expect(db.deviceToken.deleteMany).not.toHaveBeenCalled()
  })

  it("blocks each one's Apple sub and email, hashed, with no name for Yoyo's similar-name flag", async () => {
    const tx = runTx([reviewer, second])
    await removeDemoAccounts(NOW)

    const rows = tx.blockedIdentity.createMany.mock.calls.flatMap(([arg]) => arg.data)
    expect(rows).toEqual(
      expect.arrayContaining([
        { kind: 'apple', valueHmac: identityHmac('apple', '001.reviewer'), name: null },
        { kind: 'email', valueHmac: identityHmac('email', 'avery@privaterelay.appleid.com'), name: null },
        { kind: 'apple', valueHmac: identityHmac('apple', '002.leaker'), name: null },
      ])
    )
    expect(rows).toHaveLength(3)
    expect(JSON.stringify(rows)).not.toMatch(/reviewer|leaker|avery|Avery/)
    for (const [arg] of tx.blockedIdentity.createMany.mock.calls) expect(arg.skipDuplicates).toBe(true)
  })

  it('with no demo account left to remove, still signs out any demo session and writes no user', async () => {
    const tx = runTx([])
    expect(await removeDemoAccounts(NOW)).toEqual({ accounts: 0, cancelled: 0, sessions: 3, devices: 2 })
    expect(tx.user.updateMany).not.toHaveBeenCalled()
    expect(tx.blockedIdentity.createMany).not.toHaveBeenCalled()
  })
})
