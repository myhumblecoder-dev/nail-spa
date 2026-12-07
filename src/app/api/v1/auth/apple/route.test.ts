import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { POST } from './route'
import { prisma } from '@/lib/db'
import { createBearerSession } from '@/lib/apiAuth'
import { signInWithIdentity } from '@/lib/signIn'
import { hit } from '@/lib/rateLimit'
import { signTestIdToken, testJwks } from '@/lib/identity.testkit'

// The token is really verified (jose against the testkit's key set through
// the dev-only AUTH_JWKS_OVERRIDE); the user lookup, session and counter are
// mocked and have their own tests (signIn, apiAuth, rateLimit).

vi.mock('@/lib/db', () => ({
  prisma: {
    user: { findUnique: vi.fn() },
    settings: { upsert: vi.fn() },
  },
}))
vi.mock('@/lib/apiAuth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/apiAuth')>()),
  createBearerSession: vi.fn(),
}))
vi.mock('@/lib/signIn', () => ({ signInWithIdentity: vi.fn() }))
vi.mock('@/lib/rateLimit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/rateLimit')>()),
  hit: vi.fn(),
}))

const mockPrisma = vi.mocked(prisma, true)
const mockSession = vi.mocked(createBearerSession)
const mockSignIn = vi.mocked(signInWithIdentity)
const mockHit = vi.mocked(hit)

const BUNDLE_ID = 'dev.myhumblecoder.nailspa'
const EXPIRES = new Date('2026-12-31T00:00:00Z')

const ninaRow = {
  id: 'u-nina',
  name: 'Nina Park',
  role: 'CLIENT',
  status: 'PENDING',
  termsVersion: null,
  depth: null,
  isDemo: false,
  bookingPaused: false,
  joinRequest: null,
}

const post = (body: unknown, headers: Record<string, string> = {}) =>
  POST(
    new Request('http://localhost:3000/api/v1/auth/apple', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.7, 10.0.0.1', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    })
  )

const appleToken = (extra: Partial<Parameters<typeof signTestIdToken>[0]> = {}) =>
  signTestIdToken({ provider: 'apple', sub: '001.abc', aud: BUNDLE_ID, ...extra })

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv('DEV_AUTH', '1')
  vi.stubEnv('AUTH_JWKS_OVERRIDE', testJwks())
  vi.stubEnv('AUTH_APPLE_BUNDLE_ID', BUNDLE_ID)
  mockHit.mockResolvedValue({ allowed: true, count: 1, resetAt: new Date() })
  mockPrisma.settings.upsert.mockResolvedValue({ termsVersion: 1, secretPhrase: 'x', address: 'y' } as never)
  mockSession.mockResolvedValue({ sessionToken: 'tok-123', expires: EXPIRES })
})
afterEach(() => {
  vi.unstubAllEnvs()
})

describe('POST /api/v1/auth/apple', () => {
  it('signs in a first-time Apple user: 200 {token, expires, me} at needs_terms (no phone step, ADR 0110)', async () => {
    mockSignIn.mockResolvedValue({ kind: 'user', userId: 'u-nina' })
    mockPrisma.user.findUnique.mockResolvedValue(ninaRow as never)

    const res = await post({ identityToken: await appleToken({ email: 'n@privaterelay.appleid.com', emailVerified: true }), fullName: 'Nina Park' })

    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    const body = await res.json()
    expect(body).toEqual({
      token: 'tok-123',
      expires: EXPIRES.toISOString(),
      me: expect.objectContaining({ id: 'u-nina', name: 'Nina Park', stage: 'needs_terms', canInvite: false }),
    })
    expect(mockSignIn).toHaveBeenCalledWith(
      { provider: 'apple', sub: '001.abc', email: 'n@privaterelay.appleid.com', emailVerified: true },
      // `now` from clock.ts, for the owner bootstrap's admittedAt.
      { fullName: 'Nina Park', now: expect.any(Date) }
    )
    expect(mockSession).toHaveBeenCalledWith('u-nina')
  })

  it('passes no email on when the token does not say it is verified', async () => {
    mockSignIn.mockResolvedValue({ kind: 'user', userId: 'u-nina' })
    mockPrisma.user.findUnique.mockResolvedValue(ninaRow as never)

    const res = await post({ identityToken: await appleToken({ email: 'rae@example.com', emailVerified: 'false' }) })
    expect(res.status).toBe(200)
    expect(mockSignIn).toHaveBeenCalledWith({ provider: 'apple', sub: '001.abc' }, { fullName: undefined, now: expect.any(Date) })
  })

  it('answers a blocked identity 200 with stage "removed", the same shape, and no session row', async () => {
    mockSignIn.mockResolvedValue({ kind: 'blocked' })

    const res = await post({ identityToken: await appleToken() })

    expect(res.status).toBe(200)
    const body = await res.json()
    expect(Object.keys(body).sort()).toEqual(['expires', 'me', 'token'])
    expect(body.token).toMatch(/^[0-9a-f]{64}$/)
    expect(body.me).toEqual({
      id: '',
      name: null,
      role: 'CLIENT',
      stage: 'removed',
      canInvite: false,
      termsVersionRequired: 1,
      isDemo: false,
      bookingPaused: false,
      requestSentOn: null,
      canWithdrawRequest: false,
    })
    expect(mockSession).not.toHaveBeenCalled()
  })

  it('is 401 invalid_token for a wrong audience, without the verifier\'s reason', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const res = await post({ identityToken: await appleToken({ aud: 'com.someone.else' }) })

    expect(res.status).toBe(401)
    await expect(res.json()).resolves.toEqual({ error: 'invalid_token' })
    expect(mockSignIn).not.toHaveBeenCalled()
    warn.mockRestore()
  })

  it('is 401 invalid_token for a Google token sent to the Apple route', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const google = await signTestIdToken({ provider: 'apple', sub: 'g-1', aud: BUNDLE_ID, iss: 'https://accounts.google.com' })
    const res = await post({ identityToken: google })
    expect(res.status).toBe(401)
  })

  it('is 429 too_many_attempts over the per-IP limit of 30 an hour in production, counted before the token is read', async () => {
    // A production build with DEV_AUTH leaked into its environment: dev tools
    // stay off, so the production limit holds (ADR 0058).
    vi.stubEnv('NODE_ENV', 'production')
    mockHit.mockResolvedValue({ allowed: false, count: 31, resetAt: new Date() })

    const res = await post({ identityToken: 'anything' })

    expect(res.status).toBe(429)
    await expect(res.json()).resolves.toEqual({ error: 'too_many_attempts' })
    expect(mockHit).toHaveBeenCalledWith('signin:ip:203.0.113.7', 30, 60 * 60 * 1000, expect.any(Date))
    expect(mockSignIn).not.toHaveBeenCalled()
  })

  it('keeps 30 an hour outside production when DEV_AUTH is off (#179)', async () => {
    vi.stubEnv('DEV_AUTH', '')
    mockHit.mockResolvedValue({ allowed: false, count: 31, resetAt: new Date() })

    await post({ identityToken: 'anything' })

    expect(mockHit).toHaveBeenCalledWith('signin:ip:203.0.113.7', 30, 60 * 60 * 1000, expect.any(Date))
  })

  it('allows 300 an hour only when dev tools are on, so a full UI suite fits (#179)', async () => {
    mockHit.mockResolvedValue({ allowed: false, count: 301, resetAt: new Date() })

    const res = await post({ identityToken: 'anything' })

    expect(res.status).toBe(429)
    expect(mockHit).toHaveBeenCalledWith('signin:ip:203.0.113.7', 300, 60 * 60 * 1000, expect.any(Date))
  })

  it.each([
    ['no token', {}],
    ['an empty token', { identityToken: '' }],
    ['a non-string name', { identityToken: 'x', fullName: 42 }],
    ['not JSON', 'nope{'],
  ])('is 400 invalid_request for %s', async (_label, body) => {
    const res = await post(body)
    expect(res.status).toBe(400)
    await expect(res.json()).resolves.toMatchObject({ error: 'invalid_request' })
  })

  it('accepts a null fullName (the app sends one when Apple gave none)', async () => {
    mockSignIn.mockResolvedValue({ kind: 'user', userId: 'u-nina' })
    mockPrisma.user.findUnique.mockResolvedValue(ninaRow as never)

    const res = await post({ identityToken: await appleToken(), fullName: null })
    expect(res.status).toBe(200)
    expect(mockSignIn).toHaveBeenCalledWith(expect.anything(), { fullName: null, now: expect.any(Date) })
  })

  it('is 503 when the Bundle ID is not configured, rather than accepting any audience', async () => {
    vi.stubEnv('AUTH_APPLE_BUNDLE_ID', '')
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await post({ identityToken: await appleToken() })
    expect(res.status).toBe(503)
    await expect(res.json()).resolves.toEqual({ error: 'sign_in_unavailable' })
    error.mockRestore()
  })
})
