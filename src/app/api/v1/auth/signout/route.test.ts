import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { POST } from './route'
import { authenticate, revokeSession, clearSessionCookie } from '@/lib/apiAuth'

vi.mock('@/lib/db', () => ({ prisma: { settings: { upsert: vi.fn() } } }))
vi.mock('@/lib/apiAuth', () => ({
  authenticate: vi.fn(),
  revokeSession: vi.fn(),
  clearSessionCookie: vi.fn(),
}))

const mockAuthenticate = vi.mocked(authenticate)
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
    expect(mockRevoke).not.toHaveBeenCalled()
  })
})
