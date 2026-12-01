import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { requireSignedIn, requireMember, requireOwner } from './authz'
import { authenticate } from '@/lib/apiAuth'
import { getSettings } from '@/lib/settings'

// Only authenticate is faked: the cookie helpers stay real.
vi.mock('@/lib/apiAuth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/apiAuth')>()),
  authenticate: vi.fn(),
}))
vi.mock('@/lib/db', () => ({ prisma: {} }))
vi.mock('@/lib/settings', () => ({ getSettings: vi.fn() }))

const mockAuthenticate = vi.mocked(authenticate)
const mockSettings = vi.mocked(getSettings)

const APP_URL = 'http://localhost:3000'
const verified = new Date('2026-11-01T12:00:00Z')
const kara = {
  id: 'persona_l1',
  role: 'CLIENT',
  status: 'ACTIVE',
  phoneVerifiedAt: verified,
  termsVersion: 1,
  depth: 1,
}
const yoyo = { ...kara, id: 'persona_owner', role: 'OWNER', depth: 0 }
const nina = { ...kara, id: 'persona_newcomer', status: 'PENDING', phoneVerifiedAt: null, termsVersion: null }

const signedIn = (user: object, via: 'bearer' | 'cookie' = 'bearer') =>
  mockAuthenticate.mockResolvedValue({ user, via } as never)

const req = (method = 'GET', headers: Record<string, string> = {}) =>
  new Request(`${APP_URL}/api/v1/thing`, { method, headers })

async function expectError(result: unknown, status: number, error: string) {
  expect(result).toBeInstanceOf(Response)
  const res = result as Response
  expect(res.status).toBe(status)
  await expect(res.json()).resolves.toEqual({ error })
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv('APP_URL', APP_URL)
  mockSettings.mockResolvedValue({ termsVersion: 1 } as never)
})

afterEach(() => vi.unstubAllEnvs())

describe('requireSignedIn', () => {
  it('is 401 signed_out without a session', async () => {
    mockAuthenticate.mockResolvedValue(null)
    await expectError(await requireSignedIn(req()), 401, 'signed_out')
  })

  it('returns the user at any pre-admission stage', async () => {
    signedIn(nina)
    await expect(requireSignedIn(req())).resolves.toBe(nina)
  })

  it('refuses a removed member by default: phone, terms, redeem and join are not for them', async () => {
    signedIn({ ...kara, status: 'REMOVED' })
    await expectError(await requireSignedIn(req('POST', { authorization: 'Bearer t' })), 403, 'forbidden')
  })

  it('lets a removed member through only where a route opts in (/me, sign-out, delete account)', async () => {
    const rae = { ...kara, status: 'REMOVED' }
    signedIn(rae)
    await expect(requireSignedIn(req(), { allowRemoved: true })).resolves.toBe(rae)
  })

  it('still applies the Origin check to an opted-in removed member', async () => {
    signedIn({ ...kara, status: 'REMOVED' }, 'cookie')
    await expectError(await requireSignedIn(req('POST'), { allowRemoved: true }), 403, 'bad_origin')
  })

  describe('CSRF: cookie-authenticated mutations (ADR 0029)', () => {
    it.each(['POST', 'PUT', 'PATCH', 'DELETE'])('refuses %s without an Origin', async (method) => {
      signedIn(kara, 'cookie')
      await expectError(await requireSignedIn(req(method)), 403, 'bad_origin')
    })

    it('refuses a mutation from another origin', async () => {
      signedIn(kara, 'cookie')
      await expectError(await requireSignedIn(req('POST', { origin: 'https://evil.example' })), 403, 'bad_origin')
    })

    it('refuses a look-alike origin (a prefix of APP_URL is not APP_URL)', async () => {
      signedIn(kara, 'cookie')
      await expectError(
        await requireSignedIn(req('POST', { origin: 'http://localhost:3000.evil.example' })),
        403,
        'bad_origin'
      )
    })

    it('accepts a mutation whose Origin is APP_URL', async () => {
      signedIn(kara, 'cookie')
      await expect(requireSignedIn(req('POST', { origin: APP_URL }))).resolves.toBe(kara)
    })

    it('compares origins, so a trailing slash on APP_URL does not lock the website out', async () => {
      vi.stubEnv('APP_URL', `${APP_URL}/`)
      signedIn(kara, 'cookie')
      await expect(requireSignedIn(req('POST', { origin: APP_URL }))).resolves.toBe(kara)
    })

    it('fails closed when APP_URL is unset', async () => {
      vi.stubEnv('APP_URL', '')
      signedIn(kara, 'cookie')
      await expectError(await requireSignedIn(req('POST', { origin: APP_URL })), 403, 'bad_origin')
    })

    it('does not check reads', async () => {
      signedIn(kara, 'cookie')
      await expect(requireSignedIn(req('GET'))).resolves.toBe(kara)
      await expect(requireSignedIn(req('HEAD'))).resolves.toBe(kara)
    })

    it('exempts bearer-authenticated mutations: a browser cannot attach the header on its own', async () => {
      signedIn(kara, 'bearer')
      await expect(requireSignedIn(req('POST'))).resolves.toBe(kara)
    })
  })
})

describe('requireSignedIn: clearDeadCookie (sign-out only)', () => {
  const dead = (headers: Record<string, string>) => {
    mockAuthenticate.mockResolvedValue(null)
    return requireSignedIn(req('POST', headers), { allowRemoved: true, clearDeadCookie: true })
  }

  it('clears a dead session cookie sent from our own origin', async () => {
    const res = (await dead({ cookie: 'ns_session=dead', origin: APP_URL })) as Response
    expect(res.status).toBe(401)
    await expect(res.json()).resolves.toEqual({ error: 'signed_out' })
    expect(res.headers.get('set-cookie')).toMatch(/^ns_session=;.*Max-Age=0/)
  })

  it.each([
    ['no session cookie (a cross-site Lax POST arrives without it)', { origin: APP_URL }],
    ['a foreign Origin', { cookie: 'ns_session=dead', origin: 'https://evil.example' }],
    ['no Origin', { cookie: 'ns_session=dead' }],
  ])('sends no Set-Cookie with %s', async (_label, headers) => {
    const res = (await dead(headers)) as Response
    expect(res.status).toBe(401)
    expect(res.headers.get('set-cookie')).toBeNull()
  })

  it('sends no Set-Cookie when the request also carries an Authorization header', async () => {
    const res = (await dead({ cookie: 'ns_session=dead', origin: APP_URL, authorization: 'Bearer dead' })) as Response
    expect(res.status).toBe(401)
    expect(res.headers.get('set-cookie')).toBeNull()
  })

  it('never clears without the option', async () => {
    mockAuthenticate.mockResolvedValue(null)
    const res = (await requireSignedIn(req('POST', { cookie: 'ns_session=dead', origin: APP_URL }))) as Response
    expect(res.headers.get('set-cookie')).toBeNull()
  })
})

describe('refusals are never cached', () => {
  it.each([
    ['401 signed_out', () => { mockAuthenticate.mockResolvedValue(null); return requireSignedIn(req()) }],
    ['401 signed_out that clears a dead cookie', () => {
      mockAuthenticate.mockResolvedValue(null)
      return requireSignedIn(req('POST', { cookie: 'ns_session=dead', origin: APP_URL }), { clearDeadCookie: true })
    }],
    ['403 bad_origin', () => { signedIn(kara, 'cookie'); return requireSignedIn(req('POST')) }],
    ['403 forbidden (removed)', () => { signedIn({ ...kara, status: 'REMOVED' }); return requireSignedIn(req()) }],
    ['403 forbidden (not a member)', () => { signedIn(nina); return requireMember(req()) }],
    ['403 forbidden (not the owner)', () => { signedIn(kara); return requireOwner(req()) }],
  ])('%s carries cache-control: private, no-store', async (_label, run) => {
    const res = (await run()) as Response
    expect(res).toBeInstanceOf(Response)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
  })
})

describe('requireMember', () => {
  it('is 401 signed_out without a session', async () => {
    mockAuthenticate.mockResolvedValue(null)
    await expectError(await requireMember(req()), 401, 'signed_out')
  })

  it('returns an active member', async () => {
    signedIn(kara)
    await expect(requireMember(req())).resolves.toBe(kara)
  })

  it('is 403 forbidden before admission', async () => {
    signedIn(nina)
    await expectError(await requireMember(req()), 403, 'forbidden')
  })

  it('is 403 forbidden for a removed member', async () => {
    signedIn({ ...kara, status: 'REMOVED' })
    await expectError(await requireMember(req()), 403, 'forbidden')
  })

  it('checks the stage, not just status: new terms lock an ACTIVE member out until accepted', async () => {
    mockSettings.mockResolvedValue({ termsVersion: 2 } as never)
    signedIn(kara)
    await expectError(await requireMember(req()), 403, 'forbidden')
  })

  it('still applies the Origin check', async () => {
    signedIn(kara, 'cookie')
    await expectError(await requireMember(req('POST')), 403, 'bad_origin')
  })
})

describe('requireOwner', () => {
  it('returns the owner', async () => {
    signedIn(yoyo)
    await expect(requireOwner(req())).resolves.toBe(yoyo)
  })

  it('is 403 forbidden for an active client', async () => {
    signedIn(kara)
    await expectError(await requireOwner(req()), 403, 'forbidden')
  })

  it('is 401 signed_out without a session', async () => {
    mockAuthenticate.mockResolvedValue(null)
    await expectError(await requireOwner(req()), 401, 'signed_out')
  })

  it('is 403 forbidden for an owner row that is not active (e.g. on old terms)', async () => {
    mockSettings.mockResolvedValue({ termsVersion: 2 } as never)
    signedIn(yoyo)
    await expectError(await requireOwner(req()), 403, 'forbidden')
  })
})

describe('a member-only route across a terms change (S3.4)', () => {
  // Stands in for a booking route: the guard idiom and nothing else.
  async function bookingStub(request: Request) {
    const user = await requireMember(request)
    if (user instanceof Response) return user
    return Response.json({ bookings: [] })
  }

  it('serves Kara on v1, refuses her once v2 is out, and serves her again after she accepts v2', async () => {
    signedIn(kara)
    expect((await bookingStub(req())).status).toBe(200)

    mockSettings.mockResolvedValue({ termsVersion: 2 } as never)
    await expectError(await bookingStub(req()), 403, 'forbidden')

    signedIn({ ...kara, termsVersion: 2 })
    expect((await bookingStub(req())).status).toBe(200)
  })

  it('refuses a member who never accepted any version', async () => {
    signedIn({ ...kara, termsVersion: null })
    await expectError(await bookingStub(req()), 403, 'forbidden')
  })
})
