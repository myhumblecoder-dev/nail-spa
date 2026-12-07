import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { POST } from './route'
import { authenticate, revokeSession, clearSessionCookie } from '@/lib/apiAuth'
import { unregisterDeviceToken } from '@/lib/devices'

vi.mock('@/lib/db', () => ({ prisma: { settings: { upsert: vi.fn() } } }))
// hasSessionCookie stays real: whether a cookie was sent is the point here.
vi.mock('@/lib/apiAuth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/apiAuth')>()),
  authenticate: vi.fn(),
  revokeSession: vi.fn(),
  clearSessionCookie: vi.fn(),
}))

vi.mock('@/lib/devices', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/devices')>()),
  unregisterDeviceToken: vi.fn(),
}))

const mockAuthenticate = vi.mocked(authenticate)
const mockUnregister = vi.mocked(unregisterDeviceToken)
const TOKEN = 'a1b2c3d4'.repeat(8)
const mockRevoke = vi.mocked(revokeSession)
const mockClear = vi.mocked(clearSessionCookie)

const APP_URL = 'http://localhost:3000'
const post = (headers: Record<string, string>) =>
  POST(new Request(`${APP_URL}/api/v1/auth/signout`, { method: 'POST', headers }))

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv('APP_URL', APP_URL)
  mockClear.mockReturnValue('ns_session=; Max-Age=0')
  mockRevoke.mockResolvedValue(1)
})

afterEach(() => vi.unstubAllEnvs())

describe('POST /api/v1/auth/signout', () => {
  it('deletes this session and clears the cookie', async () => {
    mockAuthenticate.mockResolvedValue({ user: { id: 'persona_l1' }, via: 'bearer' } as never)
    const request = new Request(`${APP_URL}/api/v1/auth/signout`, {
      method: 'POST',
      headers: { authorization: 'Bearer t' },
    })

    const res = await POST(request)
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toEqual({ ok: true })
    expect(mockRevoke).toHaveBeenCalledWith(request)
    expect(res.headers.get('set-cookie')).toBe('ns_session=; Max-Age=0')
  })

  it('deletes this phone\'s device token when the app sends it, so pushes for the old account stop (S11.1)', async () => {
    mockAuthenticate.mockResolvedValue({ user: { id: 'persona_l1' }, via: 'bearer' } as never)

    const res = await POST(
      new Request(`${APP_URL}/api/v1/auth/signout`, {
        method: 'POST',
        headers: { authorization: 'Bearer t', 'content-type': 'application/json' },
        body: JSON.stringify({ deviceToken: TOKEN.toUpperCase() }),
      })
    )

    expect(res.status).toBe(200)
    expect(mockUnregister).toHaveBeenCalledWith('persona_l1', TOKEN)
    expect(mockRevoke).toHaveBeenCalled()
  })

  it.each([
    ['no body (the shipped app)', undefined],
    ['an empty object', '{}'],
    ['a token that is not one', JSON.stringify({ deviceToken: 'nope' })],
    ['a body that is not JSON', 'nope'],
  ])('signs out with %s and deletes no device', async (_label, body) => {
    mockAuthenticate.mockResolvedValue({ user: { id: 'persona_l1' }, via: 'bearer' } as never)

    const res = await POST(
      new Request(`${APP_URL}/api/v1/auth/signout`, { method: 'POST', headers: { authorization: 'Bearer t' }, body })
    )

    expect(res.status).toBe(200)
    expect(mockUnregister).not.toHaveBeenCalled()
    expect(mockRevoke).toHaveBeenCalled()
  })

  it('works from the website with a matching Origin', async () => {
    mockAuthenticate.mockResolvedValue({ user: { id: 'persona_l1' }, via: 'cookie' } as never)

    expect((await post({ cookie: 'ns_session=c', origin: APP_URL })).status).toBe(200)
    expect(mockRevoke).toHaveBeenCalled()
  })

  it('refuses a cookie sign-out from another site and keeps the session', async () => {
    mockAuthenticate.mockResolvedValue({ user: { id: 'persona_l1' }, via: 'cookie' } as never)

    const res = await post({ cookie: 'ns_session=c' })
    expect(res.status).toBe(403)
    await expect(res.json()).resolves.toEqual({ error: 'bad_origin' })
    expect(mockRevoke).not.toHaveBeenCalled()
  })

  it('is 401 signed_out without a session', async () => {
    mockAuthenticate.mockResolvedValue(null)

    const res = await post({})
    expect(res.status).toBe(401)
    await expect(res.json()).resolves.toEqual({ error: 'signed_out' })
    expect(mockRevoke).not.toHaveBeenCalled()
  })

  it('clears a dead cookie (unknown or expired) on the 401 from our own site, so the browser stops sending it', async () => {
    mockAuthenticate.mockResolvedValue(null)

    const res = await post({ cookie: 'ns_session=expired', origin: APP_URL })
    expect(res.status).toBe(401)
    expect(res.headers.get('set-cookie')).toBe('ns_session=; Max-Age=0')
  })

  // A cross-site Lax form POST arrives without the cookie, gets 401, and the
  // browser would apply a clearing Set-Cookie to the visitor's live session.
  it('sends no Set-Cookie on a 401 that carried no session cookie', async () => {
    mockAuthenticate.mockResolvedValue(null)

    const res = await post({ origin: APP_URL })
    expect(res.status).toBe(401)
    expect(res.headers.get('set-cookie')).toBeNull()
  })

  it.each([
    ['a foreign Origin', { origin: 'https://evil.example' }],
    ['no Origin', {}],
  ])('sends no Set-Cookie for a dead cookie with %s', async (_label, headers) => {
    mockAuthenticate.mockResolvedValue(null)

    const res = await post({ cookie: 'ns_session=expired', ...headers })
    expect(res.status).toBe(401)
    expect(res.headers.get('set-cookie')).toBeNull()
  })

  it('sends no Set-Cookie for a bearer-only 401', async () => {
    mockAuthenticate.mockResolvedValue(null)

    const res = await post({ authorization: 'Bearer dead', origin: APP_URL })
    expect(res.status).toBe(401)
    expect(res.headers.get('set-cookie')).toBeNull()
  })

  it('lets a removed member sign out', async () => {
    mockAuthenticate.mockResolvedValue({ user: { id: 'persona_removed', status: 'REMOVED' }, via: 'bearer' } as never)

    expect((await post({ authorization: 'Bearer t' })).status).toBe(200)
    expect(mockRevoke).toHaveBeenCalled()
  })

  it('does not clear the cookie on a cross-site attempt', async () => {
    mockAuthenticate.mockResolvedValue({ user: { id: 'persona_l1' }, via: 'cookie' } as never)

    const res = await post({ cookie: 'ns_session=c', origin: 'https://evil.example' })
    expect(res.status).toBe(403)
    expect(res.headers.get('set-cookie')).toBeNull()
  })
})
