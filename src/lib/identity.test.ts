import { createHmac } from 'node:crypto'
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest'
import { SignJWT, createLocalJWKSet, generateKeyPair, type CryptoKey } from 'jose'
import { verifyIdToken, InvalidIdTokenError, jwksFor } from './identity'
import { signTestIdToken, testJwks } from './identity.testkit'

// Verification is the whole security boundary of sign-in, so these run the
// real jose verification against real signatures. Only the key set is local
// (injected), never fetched from Apple or Google.

const BUNDLE_ID = 'dev.myhumblecoder.nailspa'
const GOOGLE_IOS = 'dev-google-ios-client-id'
const jwks = createLocalJWKSet(JSON.parse(testJwks()))
const deps = { jwks }

let attackerKey: CryptoKey

beforeAll(async () => {
  attackerKey = (await generateKeyPair('RS256')).privateKey
})

afterEach(() => {
  vi.unstubAllEnvs()
})

const apple = (extra: Partial<Parameters<typeof signTestIdToken>[0]> = {}) =>
  signTestIdToken({ provider: 'apple', sub: '001.abc', aud: BUNDLE_ID, ...extra })

async function rejects(promise: Promise<unknown>) {
  await expect(promise).rejects.toBeInstanceOf(InvalidIdTokenError)
}

describe('verifyIdToken', () => {
  it('returns the Apple identity with email and verified flag', async () => {
    const token = await apple({ email: 'nina@privaterelay.appleid.com', emailVerified: 'true' })
    await expect(verifyIdToken('apple', token, { aud: BUNDLE_ID }, deps)).resolves.toEqual({
      provider: 'apple',
      sub: '001.abc',
      email: 'nina@privaterelay.appleid.com',
      emailVerified: true,
    })
  })

  it('needs no email (Apple sends it on the first authorization only)', async () => {
    await expect(verifyIdToken('apple', await apple(), { aud: BUNDLE_ID }, deps)).resolves.toEqual({
      provider: 'apple',
      sub: '001.abc',
    })
  })

  it.each([true, 'true'] as const)('keeps the email when email_verified is %j', async (emailVerified) => {
    const token = await apple({ email: 'a@b.co', emailVerified })
    await expect(verifyIdToken('apple', token, { aud: BUNDLE_ID }, deps)).resolves.toEqual({
      provider: 'apple',
      sub: '001.abc',
      email: 'a@b.co',
      emailVerified: true,
    })
  })

  // An unverified claim is anyone's to make: storing it, or matching it
  // against the block list, would let a stranger lock out its real owner.
  it.each([
    ['false', false],
    ['the string "false"', 'false'],
    ['missing', undefined],
  ] as const)('drops the email entirely when email_verified is %s', async (_label, emailVerified) => {
    const token = await signTestIdToken({
      provider: 'google', sub: 'g-1', aud: GOOGLE_IOS, email: 'alice@example.com', emailVerified,
    })
    await expect(verifyIdToken('google', token, { aud: GOOGLE_IOS }, deps)).resolves.toEqual({
      provider: 'google',
      sub: 'g-1',
    })
  })

  it('rejects a token issued more than an hour ago, even if exp is later', async () => {
    const token = await apple({ now: new Date(Date.now() - 2 * 60 * 60 * 1000), expiresIn: 3 * 60 * 60 })
    await rejects(verifyIdToken('apple', token, { aud: BUNDLE_ID }, deps))
  })

  it('rejects an iat in the future beyond a minute of clock skew, and allows a little', async () => {
    const future = await apple({ now: new Date(Date.now() + 5 * 60 * 1000) })
    await rejects(verifyIdToken('apple', future, { aud: BUNDLE_ID }, deps))
    const skewed = await apple({ now: new Date(Date.now() + 20 * 1000) })
    await expect(verifyIdToken('apple', skewed, { aud: BUNDLE_ID }, deps)).resolves.toMatchObject({ sub: '001.abc' })
  })

  it('rejects a multi-audience token even when ours is among them', async () => {
    await rejects(verifyIdToken('apple', await apple({ aud: [BUNDLE_ID, 'com.other'] }), { aud: BUNDLE_ID }, deps))
    await rejects(verifyIdToken('apple', await apple({ aud: [BUNDLE_ID] }), { aud: BUNDLE_ID }, deps))
  })

  it("checks Google's azp when present", async () => {
    const ok = await signTestIdToken({ provider: 'google', sub: 'g-1', aud: GOOGLE_IOS, azp: GOOGLE_IOS })
    await expect(verifyIdToken('google', ok, { aud: GOOGLE_IOS }, deps)).resolves.toMatchObject({ sub: 'g-1' })
    const other = await signTestIdToken({ provider: 'google', sub: 'g-1', aud: GOOGLE_IOS, azp: 'someone-elses-client' })
    await rejects(verifyIdToken('google', other, { aud: GOOGLE_IOS }, deps))
  })

  it.each(['https://accounts.google.com', 'accounts.google.com'])('accepts Google issuer %s', async (iss) => {
    const token = await signTestIdToken({ provider: 'google', sub: 'g-1', aud: GOOGLE_IOS, iss })
    await expect(verifyIdToken('google', token, { aud: GOOGLE_IOS }, deps)).resolves.toEqual({
      provider: 'google',
      sub: 'g-1',
    })
  })

  it("rejects one provider's token presented as the other's", async () => {
    const google = await signTestIdToken({ provider: 'google', sub: 'g-1', aud: BUNDLE_ID })
    await rejects(verifyIdToken('apple', google, { aud: BUNDLE_ID }, deps))
    await rejects(verifyIdToken('google', await apple({ aud: GOOGLE_IOS }), { aud: GOOGLE_IOS }, deps))
  })

  it('rejects a wrong audience', async () => {
    await rejects(verifyIdToken('apple', await apple({ aud: 'com.someone.else' }), { aud: BUNDLE_ID }, deps))
  })

  it('rejects an empty expected audience rather than accepting any', async () => {
    await rejects(verifyIdToken('apple', await apple(), { aud: '' }, deps))
  })

  it('rejects an expired token', async () => {
    await rejects(verifyIdToken('apple', await apple({ expiresIn: -60 }), { aud: BUNDLE_ID }, deps))
  })

  it('rejects a token without exp', async () => {
    const token = await new SignJWT({})
      .setProtectedHeader({ alg: 'RS256', kid: 'nail-spa-testkit-1' })
      .setIssuer('https://appleid.apple.com')
      .setAudience(BUNDLE_ID)
      .setSubject('001.abc')
      .sign(attackerKey)
    await rejects(verifyIdToken('apple', token, { aud: BUNDLE_ID }, deps))
  })

  it('rejects a token signed by a key the provider does not publish', async () => {
    const token = await new SignJWT({})
      .setProtectedHeader({ alg: 'RS256', kid: 'nail-spa-testkit-1' })
      .setIssuer('https://appleid.apple.com')
      .setAudience(BUNDLE_ID)
      .setSubject('001.abc')
      .setIssuedAt()
      .setExpirationTime('10m')
      .sign(attackerKey)
    await rejects(verifyIdToken('apple', token, { aud: BUNDLE_ID }, deps))
  })

  it('rejects an HS256 token (algorithm confusion)', async () => {
    // Built by hand: jose will not sign HS256 with a key under jsdom.
    const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url')
    const now = Math.floor(Date.now() / 1000)
    const body = `${b64({ alg: 'HS256', kid: 'nail-spa-testkit-1' })}.${b64({
      iss: 'https://appleid.apple.com', aud: BUNDLE_ID, sub: '001.abc', iat: now, exp: now + 600,
    })}`
    const sig = createHmac('sha256', 'x'.repeat(32)).update(body).digest('base64url')
    await rejects(verifyIdToken('apple', `${body}.${sig}`, { aud: BUNDLE_ID }, deps))
  })

  it('rejects garbage', async () => {
    await rejects(verifyIdToken('apple', 'not.a.jwt', { aud: BUNDLE_ID }, deps))
  })

  it('checks the nonce when one is expected', async () => {
    const token = await apple({ nonce: 'n-1' })
    await expect(verifyIdToken('apple', token, { aud: BUNDLE_ID, nonce: 'n-1' }, deps)).resolves.toMatchObject({
      sub: '001.abc',
    })
    await rejects(verifyIdToken('apple', token, { aud: BUNDLE_ID, nonce: 'n-2' }, deps))
    await rejects(verifyIdToken('apple', await apple(), { aud: BUNDLE_ID, nonce: 'n-1' }, deps))
  })

  it('carries no verifier detail in its message', async () => {
    const err = await verifyIdToken('apple', await apple({ aud: 'x' }), { aud: BUNDLE_ID }, deps).catch((e) => e)
    expect(err.message).toBe('invalid_token')
    // The reason is kept for server logs only.
    expect(err.reason).toBeTruthy()
  })
})

describe('jwksFor (AUTH_JWKS_OVERRIDE)', () => {
  it('uses the override key set in local dev', async () => {
    vi.stubEnv('DEV_AUTH', '1')
    vi.stubEnv('AUTH_JWKS_OVERRIDE', testJwks())
    await expect(verifyIdToken('apple', await apple(), { aud: BUNDLE_ID })).resolves.toMatchObject({ sub: '001.abc' })
  })

  // With the override ignored the real provider key set is asked for; fetch
  // is stubbed to fail so no test ever reaches Apple.
  it.each([
    ['dev tools are off', { NODE_ENV: 'test', DEV_AUTH: '0' }],
    ['in production, even with DEV_AUTH', { NODE_ENV: 'production', DEV_AUTH: '1' }],
  ])('is ignored when %s', async (_label, env) => {
    const fetch = vi.fn(async () => {
      throw new Error('no network in tests')
    })
    vi.stubGlobal('fetch', fetch)
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v)
    vi.stubEnv('AUTH_JWKS_OVERRIDE', testJwks())
    await rejects(verifyIdToken('apple', await apple(), { aud: BUNDLE_ID }))
    expect(fetch).toHaveBeenCalled()
    vi.unstubAllGlobals()
  })

  it('keeps one cached remote key set per provider', () => {
    expect(jwksFor('apple')).toBe(jwksFor('apple'))
    expect(jwksFor('apple')).not.toBe(jwksFor('google'))
  })
})
