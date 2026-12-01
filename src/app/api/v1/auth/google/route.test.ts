import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { POST } from './route'
import { prisma } from '@/lib/db'
import { createBearerSession } from '@/lib/apiAuth'
import { signInWithIdentity } from '@/lib/signIn'
import { hit } from '@/lib/rateLimit'
import { signTestIdToken, testJwks } from '@/lib/identity.testkit'

// Same handler as the Apple route (src/lib/nativeSignIn.ts); this checks what
// differs: the body field, the Google issuers and the iOS client ID audience.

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

const CLIENT_ID = 'dev-google-ios-client-id'
const EXPIRES = new Date('2026-12-31T00:00:00Z')

const karaRow = {
  id: 'persona_l1',
  name: 'Kara Lee',
  role: 'CLIENT',
  status: 'ACTIVE',
  phone: '+15555550101',
  phoneVerifiedAt: new Date('2026-11-01T00:00:00Z'),
  termsVersion: 1,
  depth: 1,
  isDemo: false,
  joinRequest: null,
}

const post = (body: unknown) =>
  POST(
    new Request('http://localhost:3000/api/v1/auth/google', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  )

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv('DEV_AUTH', '1')
  vi.stubEnv('AUTH_JWKS_OVERRIDE', testJwks())
  vi.stubEnv('AUTH_GOOGLE_IOS_CLIENT_ID', CLIENT_ID)
  mockHit.mockResolvedValue({ allowed: true, count: 1, resetAt: new Date() })
  mockPrisma.settings.upsert.mockResolvedValue({ termsVersion: 1 } as never)
  mockSession.mockResolvedValue({ sessionToken: 'tok-kara', expires: EXPIRES })
})
afterEach(() => {
  vi.unstubAllEnvs()
})

describe('POST /api/v1/auth/google', () => {
  it.each(['https://accounts.google.com', 'accounts.google.com'])(
    'signs a returning Google user (iss %s) into their own account',
    async (iss) => {
      mockSignIn.mockResolvedValue({ kind: 'user', userId: 'persona_l1' })
      mockPrisma.user.findUnique.mockResolvedValue(karaRow as never)
      const idToken = await signTestIdToken({ provider: 'google', sub: 'g-1', aud: CLIENT_ID, iss })

      const res = await post({ idToken })

      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body.me).toMatchObject({ id: 'persona_l1', stage: 'active' })
      expect(body.token).toBe('tok-kara')
      expect(mockSignIn).toHaveBeenCalledWith({ provider: 'google', sub: 'g-1' }, { fullName: undefined })
      // Unknown body fields never stop a sign-in (older and newer app builds).
    }
  )

  it('is 401 invalid_token when the audience is the Apple bundle ID', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const idToken = await signTestIdToken({ provider: 'google', sub: 'g-1', aud: 'dev.myhumblecoder.nailspa' })
    const res = await post({ idToken })
    expect(res.status).toBe(401)
    await expect(res.json()).resolves.toEqual({ error: 'invalid_token' })
  })

  it('reads idToken, not identityToken', async () => {
    const res = await post({ identityToken: 'x' })
    expect(res.status).toBe(400)
  })

  it('is 429 too_many_attempts over the limit; no IP header falls in the "unknown" bucket', async () => {
    mockHit.mockResolvedValue({ allowed: false, count: 31, resetAt: new Date() })
    const res = await post({ idToken: 'x' })
    expect(res.status).toBe(429)
    expect(mockHit).toHaveBeenCalledWith('signin:ip:unknown', 30, 60 * 60 * 1000, expect.any(Date))
  })
})
