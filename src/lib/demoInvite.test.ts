import { describe, it, expect, vi, beforeEach } from 'vitest'
import { prisma } from '@/lib/db'
import { hashCode } from '@/lib/codes'
import {
  DEMO_INVITE_DAYS,
  demoInviteTarget,
  endDemoSessions,
  parseDemoInviteArgs,
  provisionDemoInvite,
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
vi.mock('@/lib/codes', async (orig) => ({
  ...(await orig<typeof import('@/lib/codes')>()),
  newCode: vi.fn(() => 'DEMOCODE00000000000000'),
}))

const db = vi.mocked(prisma, true)
const NOW = new Date('2026-12-05T15:00:00Z')
const DAY = 24 * 60 * 60 * 1000

describe('parseDemoInviteArgs', () => {
  it('defaults to a fresh demo invite for 30 days, local databases refused', () => {
    expect(parseDemoInviteArgs([])).toEqual({ ok: true, allowLocal: false, revoke: false, endSessions: false, days: DEMO_INVITE_DAYS })
    expect(DEMO_INVITE_DAYS).toBe(30)
  })

  it('reads --allow-local, --revoke and --days N', () => {
    expect(parseDemoInviteArgs(['--allow-local', '--days', '14'])).toEqual({
      ok: true,
      allowLocal: true,
      revoke: false,
      endSessions: false,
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
