import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { DELETE, GET, PATCH } from './route'
import { prisma } from '@/lib/db'
import { authenticate, clearSessionCookie } from '@/lib/apiAuth'
import { now } from '@/lib/clock'
import { after } from 'next/server'
import { deleteAccount, revokeAppleTokens } from '@/lib/deletion'
import { ME_SELECT } from '@/lib/dto'

vi.mock('@/lib/db', () => ({
  prisma: {
    user: { findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    settings: { upsert: vi.fn() },
  },
}))
vi.mock('@/lib/apiAuth', () => ({ authenticate: vi.fn(), clearSessionCookie: vi.fn() }))
vi.mock('@/lib/clock', () => ({ now: vi.fn() }))
vi.mock('next/server', () => ({ after: vi.fn() }))
// The tombstone itself is proven in src/lib/deletion.test.ts and on Postgres
// in deletion.db.test.ts; here, the route's guard, body and answers.
vi.mock('@/lib/deletion', () => ({ deleteAccount: vi.fn(), revokeAppleTokens: vi.fn() }))

const mockPrisma = vi.mocked(prisma, true)
const mockAuthenticate = vi.mocked(authenticate)
const mockDelete = vi.mocked(deleteAccount)
const mockAfter = vi.mocked(after)
const APP_URL = 'http://localhost:3000'
const NOW = new Date('2026-12-03T15:00:00Z')

const priyaRow = {
  id: 'persona_requester',
  name: 'Priya Shah',
  role: 'CLIENT',
  status: 'PENDING',
  termsVersion: 1,
  depth: null,
  isDemo: false,
  bookingPaused: false,
  joinRequestCount: 1,
  joinRequest: { status: 'CONFIRMING', createdAt: new Date('2026-11-30T15:15:00Z') },
}

const get = () => GET(new Request('http://localhost:3000/api/v1/me', { headers: { authorization: 'Bearer t' } }))

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv('APP_URL', APP_URL)
  vi.mocked(now).mockReturnValue(NOW)
  vi.mocked(clearSessionCookie).mockReturnValue('ns_session=; Max-Age=0')
  mockPrisma.settings.upsert.mockResolvedValue({ termsVersion: 1, timezone: 'America/New_York', secretPhrase: 'babycakes', address: '1 Home St' } as never)
})

afterEach(() => vi.unstubAllEnvs())

describe('GET /api/v1/me', () => {
  it('is 401 signed_out without a session', async () => {
    mockAuthenticate.mockResolvedValue(null)

    const res = await get()
    expect(res.status).toBe(401)
    await expect(res.json()).resolves.toEqual({ error: 'signed_out' })
  })

  it("returns the caller's DTO, read with the DTO's own select", async () => {
    mockAuthenticate.mockResolvedValue({ user: { id: 'persona_requester' }, via: 'bearer' } as never)
    mockPrisma.user.findUnique.mockResolvedValue(priyaRow as never)

    const res = await get()
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toEqual({
      id: 'persona_requester',
      name: 'Priya Shah',
      role: 'CLIENT',
      stage: 'request_pending',
      canInvite: false,
      termsVersionRequired: 1,
      isDemo: false,
      bookingPaused: false,
      requestSentOn: '2026-11-30',
      // Her first request: she may take it back and send a corrected one (ADR 0119).
      canWithdrawRequest: true,
    })
    expect(mockPrisma.user.findUnique).toHaveBeenCalledWith({
      where: { id: 'persona_requester' },
      select: ME_SELECT,
    })
  })

  it('is never cached by a browser or proxy: it is per-person', async () => {
    mockAuthenticate.mockResolvedValue({ user: { id: 'persona_requester' }, via: 'bearer' } as never)
    mockPrisma.user.findUnique.mockResolvedValue(priyaRow as never)

    expect((await get()).headers.get('cache-control')).toBe('private, no-store')
  })

  it('gives a newcomer whom Apple sent no name name: null at needs_terms, so the terms screen asks (ADR 0110)', async () => {
    mockAuthenticate.mockResolvedValue({ user: { id: 'persona_newcomer' }, via: 'bearer' } as never)
    mockPrisma.user.findUnique.mockResolvedValue({ ...priyaRow, id: 'persona_newcomer', name: null, termsVersion: null, joinRequest: null } as never)

    await expect((await get()).json()).resolves.toMatchObject({ id: 'persona_newcomer', name: null, stage: 'needs_terms' })
  })

  it('answers a removed member with stage removed, not 403: the app needs it to show the neutral screen', async () => {
    mockAuthenticate.mockResolvedValue({ user: { id: 'persona_removed', status: 'REMOVED' }, via: 'bearer' } as never)
    mockPrisma.user.findUnique.mockResolvedValue({
      ...priyaRow,
      id: 'persona_removed',
      status: 'REMOVED',
      depth: 2,
      joinRequest: null,
    } as never)

    const res = await get()
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({ id: 'persona_removed', stage: 'removed' })
  })

  it('is 401 if the user row vanished between the session read and this one', async () => {
    mockAuthenticate.mockResolvedValue({ user: { id: 'gone' }, via: 'bearer' } as never)
    mockPrisma.user.findUnique.mockResolvedValue(null)

    expect((await get()).status).toBe(401)
  })
})

const karaUser = { id: 'persona_l1', role: 'CLIENT', status: 'ACTIVE' }
const karaMe = {
  id: 'persona_l1',
  name: 'Kara Lee-Wong',
  role: 'CLIENT',
  status: 'ACTIVE',
  termsVersion: 1,
  depth: 1,
  isDemo: false,
  bookingPaused: false,
  joinRequest: null,
}

const send = (method: 'PATCH' | 'DELETE', body: unknown, headers: Record<string, string> = { authorization: 'Bearer t' }) => {
  const request = new Request(`${APP_URL}/api/v1/me`, {
    method,
    headers: { 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  })
  return method === 'PATCH' ? PATCH(request) : DELETE(request)
}

describe('PATCH /api/v1/me (change name)', () => {
  beforeEach(() => {
    mockAuthenticate.mockResolvedValue({ user: karaUser, via: 'bearer' } as never)
    mockPrisma.user.updateMany.mockResolvedValue({ count: 1 } as never)
    mockPrisma.user.findUnique.mockResolvedValue(karaMe as never)
  })

  it('never writes a name onto a tombstone: the update excludes DELETED rows, and 0 rows is 401 (review of PR #132)', async () => {
    mockPrisma.user.updateMany.mockResolvedValue({ count: 0 } as never)

    const res = await send('PATCH', { name: 'Kara' })
    expect(res.status).toBe(401)
    await expect(res.json()).resolves.toEqual({ error: 'signed_out' })
    expect(mockPrisma.user.updateMany).toHaveBeenCalledWith({
      where: { id: 'persona_l1', status: { not: 'DELETED' } },
      data: { name: 'Kara' },
    })
    expect(mockPrisma.user.update).not.toHaveBeenCalled()
  })

  it('stores the cleaned name and answers the /me DTO', async () => {
    const res = await send('PATCH', { name: '  Kara   Lee-Wong ' })

    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    await expect(res.json()).resolves.toEqual({
      id: 'persona_l1',
      name: 'Kara Lee-Wong',
      role: 'CLIENT',
      stage: 'active',
      canInvite: true,
      termsVersionRequired: 1,
      isDemo: false,
      bookingPaused: false,
      requestSentOn: null,
      canWithdrawRequest: false,
    })
    expect(mockPrisma.user.updateMany).toHaveBeenCalledWith({
      where: { id: 'persona_l1', status: { not: 'DELETED' } },
      data: { name: 'Kara Lee-Wong' },
    })
    expect(mockPrisma.user.findUnique).toHaveBeenCalledWith({ where: { id: 'persona_l1' }, select: ME_SELECT })
  })

  it('writes the name and nothing else, whatever else the body carries', async () => {
    await send('PATCH', { name: 'Kara', role: 'OWNER', status: 'ACTIVE', phone: '+15555550199', depth: 0 })
    expect(mockPrisma.user.updateMany.mock.calls[0][0]).toMatchObject({ data: { name: 'Kara' } })
    expect(Object.keys(mockPrisma.user.updateMany.mock.calls[0][0].data as object)).toEqual(['name'])
  })

  it.each([
    ['missing', {}],
    ['blank', { name: '   ' }],
    ['over 60 characters', { name: 'K'.repeat(61) }],
    ['with digits', { name: 'Kara 2' }],
    ['a link', { name: 'evil.example' }],
    ['a line break', { name: 'Kara\nLee' }],
    ['not a string', { name: 42 }],
    ['not JSON', 'nope'],
  ])('is 400 bad_name for a name that is %s, writing nothing', async (_label, body) => {
    const res = await send('PATCH', body)
    expect(res.status).toBe(400)
    await expect(res.json()).resolves.toMatchObject({ error: 'bad_name', message: expect.any(String) })
    expect(mockPrisma.user.updateMany).not.toHaveBeenCalled()
  })

  it('accepts a one-letter name', async () => {
    expect((await send('PATCH', { name: 'K' })).status).toBe(200)
  })

  // The terms screen asks for a name when Apple sent none (ADR 0110) and saves
  // it here before accepting, so it must work at needs_terms.
  it('lets a newcomer at needs_terms with no name set one, and answers her stage', async () => {
    const nina = { id: 'persona_newcomer', role: 'CLIENT', status: 'PENDING', termsVersion: null, name: null }
    mockAuthenticate.mockResolvedValue({ user: nina, via: 'bearer' } as never)
    mockPrisma.user.findUnique.mockResolvedValue({
      ...karaMe,
      ...nina,
      name: 'Nina',
      depth: null,
    } as never)

    const res = await send('PATCH', { name: 'Nina' })
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({ name: 'Nina', stage: 'needs_terms', canInvite: false })
    expect(mockPrisma.user.updateMany).toHaveBeenCalledWith({
      where: { id: 'persona_newcomer', status: { not: 'DELETED' } },
      data: { name: 'Nina' },
    })
  })

  it('is 401 signed_out without a session', async () => {
    mockAuthenticate.mockResolvedValue(null)
    expect((await send('PATCH', { name: 'Kara' })).status).toBe(401)
    expect(mockPrisma.user.updateMany).not.toHaveBeenCalled()
  })

  it('is 403 for a removed member (ADR 0074)', async () => {
    mockAuthenticate.mockResolvedValue({ user: { ...karaUser, status: 'REMOVED' }, via: 'bearer' } as never)
    expect((await send('PATCH', { name: 'Kara' })).status).toBe(403)
    expect(mockPrisma.user.updateMany).not.toHaveBeenCalled()
  })

  it('is 403 bad_origin for a cookie request from another site (ADR 0029)', async () => {
    mockAuthenticate.mockResolvedValue({ user: karaUser, via: 'cookie' } as never)
    const res = await send('PATCH', { name: 'Kara' }, { origin: 'https://evil.example' })
    expect(res.status).toBe(403)
    expect(mockPrisma.user.updateMany).not.toHaveBeenCalled()
  })
})

describe('DELETE /api/v1/me (delete account)', () => {
  beforeEach(() => {
    mockAuthenticate.mockResolvedValue({ user: karaUser, via: 'bearer' } as never)
    mockDelete.mockResolvedValue({
      ok: true,
      cancelled: [{ id: 'bk_kara_tomorrow', date: '2026-12-04' }],
      appleRevokeDue: true,
      appleSub: '001234.kara.0042',
    })
  })

  /** Runs whatever the route handed to after(), as Next does once the response is sent. */
  const runAfter = async () => {
    for (const [task] of mockAfter.mock.calls) await (task as () => Promise<unknown>)()
  }

  it('deletes and answers {ok: true}; the Apple revoke is left to after(), with the code (review of PR #132)', async () => {
    const res = await send('DELETE', { confirm: 'DELETE', appleAuthorizationCode: 'c-123' })

    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    await expect(res.json()).resolves.toEqual({ ok: true })
    expect(mockDelete).toHaveBeenCalledWith('persona_l1', NOW)
    // Nothing called Apple while the request was answered.
    expect(revokeAppleTokens).not.toHaveBeenCalled()
    expect(mockAfter).toHaveBeenCalledTimes(1)

    await runAfter()
    // With her Apple sub, so only a grant that is hers is revoked (#175).
    expect(revokeAppleTokens).toHaveBeenCalledWith('persona_l1', NOW, 'c-123', '001234.kara.0042')
  })

  it('schedules the revoke whenever deleteAccount says it is due: one condition, appleSub !== null, in both places', async () => {
    // An Account row with an empty providerAccountId is still an Apple
    // sign-in: deleteAccount calls the revoke due, so the route must run it
    // and let the ledger record the outcome, not silently skip it.
    mockDelete.mockResolvedValue({ ok: true, cancelled: [], appleRevokeDue: true, appleSub: '' })
    expect((await send('DELETE', { confirm: 'DELETE', appleAuthorizationCode: 'c-123' })).status).toBe(200)
    expect(mockAfter).toHaveBeenCalledTimes(1)
    await runAfter()
    expect(revokeAppleTokens).toHaveBeenCalledWith('persona_l1', NOW, 'c-123', '')
  })

  it('schedules no revoke for someone with no Apple sign-in', async () => {
    mockDelete.mockResolvedValue({ ok: true, cancelled: [], appleRevokeDue: false, appleSub: null })
    expect((await send('DELETE', { confirm: 'DELETE', appleAuthorizationCode: 'c-123' })).status).toBe(200)
    expect(mockAfter).not.toHaveBeenCalled()
  })

  it('deletes without an Apple code too (the website): the revoke records no_code, best effort', async () => {
    expect((await send('DELETE', { confirm: 'DELETE' })).status).toBe(200)
    await runAfter()
    expect(revokeAppleTokens).toHaveBeenCalledWith('persona_l1', NOW, null, '001234.kara.0042')
  })

  it('ignores an Apple code that is not a usable string rather than refusing the deletion', async () => {
    await send('DELETE', { confirm: 'DELETE', appleAuthorizationCode: 42 })
    await send('DELETE', { confirm: 'DELETE', appleAuthorizationCode: 'x'.repeat(2049) })
    await runAfter()
    expect(vi.mocked(revokeAppleTokens).mock.calls.map((c) => c[2])).toEqual([null, null])
  })

  it('schedules nothing when the deletion is refused', async () => {
    mockDelete.mockResolvedValue({ ok: false, status: 404, error: 'not_found', message: 'x' })
    await send('DELETE', { confirm: 'DELETE', appleAuthorizationCode: 'c-123' })
    expect(mockAfter).not.toHaveBeenCalled()
  })

  it.each([
    ['no body', undefined],
    ['not JSON', 'nope'],
    ['no confirm', { appleAuthorizationCode: 'c-123' }],
    ['the wrong word', { confirm: 'delete' }],
    ['true', { confirm: true }],
  ])('is 400 confirm_required with %s, deleting nothing', async (_label, body) => {
    const res = await send('DELETE', body)
    expect(res.status).toBe(400)
    await expect(res.json()).resolves.toMatchObject({ error: 'confirm_required', message: expect.any(String) })
    expect(mockDelete).not.toHaveBeenCalled()
  })

  it('is 400 owner_cannot_delete for Yoyo', async () => {
    mockAuthenticate.mockResolvedValue({ user: { ...karaUser, id: 'persona_owner', role: 'OWNER' }, via: 'bearer' } as never)
    mockDelete.mockResolvedValue({
      ok: false,
      status: 400,
      error: 'owner_cannot_delete',
      message: "The studio owner's account can't be deleted in the app.",
    })

    const res = await send('DELETE', { confirm: 'DELETE' })
    expect(res.status).toBe(400)
    await expect(res.json()).resolves.toEqual({
      error: 'owner_cannot_delete',
      message: "The studio owner's account can't be deleted in the app.",
    })
  })

  it('lets a removed member delete their account (ADR 0074)', async () => {
    mockAuthenticate.mockResolvedValue({ user: { ...karaUser, status: 'REMOVED' }, via: 'bearer' } as never)
    expect((await send('DELETE', { confirm: 'DELETE' })).status).toBe(200)
    expect(mockDelete).toHaveBeenCalled()
  })

  it('answers 401 signed_out when a racing request already deleted the account', async () => {
    mockDelete.mockResolvedValue({ ok: false, status: 404, error: 'not_found', message: "We couldn't find that account." })
    const res = await send('DELETE', { confirm: 'DELETE' })
    expect(res.status).toBe(401)
    await expect(res.json()).resolves.toEqual({ error: 'signed_out' })
  })

  it('is 401 signed_out without a session', async () => {
    mockAuthenticate.mockResolvedValue(null)
    expect((await send('DELETE', { confirm: 'DELETE' })).status).toBe(401)
    expect(mockDelete).not.toHaveBeenCalled()
  })

  it('clears the website session cookie; the app’s bearer answer sets none', async () => {
    mockAuthenticate.mockResolvedValue({ user: karaUser, via: 'cookie' } as never)
    const web = await send('DELETE', { confirm: 'DELETE' }, { origin: APP_URL, cookie: 'ns_session=abc' })
    expect(web.status).toBe(200)
    expect(web.headers.get('set-cookie')).toBe('ns_session=; Max-Age=0')

    mockAuthenticate.mockResolvedValue({ user: karaUser, via: 'bearer' } as never)
    const app = await send('DELETE', { confirm: 'DELETE' })
    expect(app.headers.get('set-cookie')).toBeNull()
  })

  it('is 403 bad_origin for a cookie request from another site, deleting nothing (ADR 0029)', async () => {
    mockAuthenticate.mockResolvedValue({ user: karaUser, via: 'cookie' } as never)
    const res = await send('DELETE', { confirm: 'DELETE' }, { origin: 'https://evil.example', cookie: 'ns_session=abc' })
    expect(res.status).toBe(403)
    expect(mockDelete).not.toHaveBeenCalled()
  })
})
