import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest'
import { decodeProtectedHeader, exportPKCS8, exportSPKI, generateKeyPair, importSPKI, jwtVerify, SignJWT, type CryptoKey } from 'jose'
import { APPLE_REVOKE_ENV, appleClientSecret, appleRevoke, missingAppleRevokeEnv } from './appleRevoke'
import { FAKE_REVOKE_FAIL_CODE, FAKE_REVOKE_OTHER_APPLE_ID_CODE, fakeAppleRevoke } from './fake/appleRevoke'
import { clear, list } from '@/lib/outbox'

// Fetch is mocked: no test here reaches Apple. The key is generated per run,
// never committed, and the IDs are made-up shapes.
const fetchMock = vi.fn<typeof fetch>()

const NOW = new Date('2026-12-03T15:00:00Z')
const NOW_S = NOW.getTime() / 1000
let privatePem = ''
let publicPem = ''
let appleKey: CryptoKey

/** The account being deleted: its Apple sub, as stored on its Account row. */
const SUB = '001234.abcdef0123456789.0042'

/**
 * An id_token as Apple's /auth/token returns it. Signed with a throwaway key
 * of ours, not Apple's: the provider reads it without checking the signature
 * (it came straight from Apple over TLS, in answer to our own request).
 */
const idToken = (claims: Record<string, unknown>) =>
  new SignJWT(claims)
    .setProtectedHeader({ alg: 'ES256', kid: 'apple-kid' })
    .setIssuer('https://appleid.apple.com')
    .setAudience('dev.myhumblecoder.nailspa')
    .setIssuedAt(NOW_S)
    .setExpirationTime(NOW_S + 600)
    .sign(appleKey)
const exchanged = async (sub: string | null = SUB, extra: Record<string, unknown> = { access_token: 'at-1', refresh_token: 'rt-1' }) =>
  json(200, { token_type: 'bearer', expires_in: 3600, ...extra, ...(sub === null ? {} : { id_token: await idToken({ sub }) }) })

const ENV = () => ({
  AUTH_APPLE_KEY_ID: 'KEYID12345',
  // As Vercel holds it: one line, newlines escaped.
  AUTH_APPLE_PRIVATE_KEY: privatePem.replace(/\n/g, '\\n'),
  APNS_TEAM_ID: 'TEAMID1234',
  AUTH_APPLE_BUNDLE_ID: 'dev.myhumblecoder.nailspa',
})

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const form = (init: RequestInit | undefined) => Object.fromEntries(new URLSearchParams(String(init?.body)))

beforeAll(async () => {
  const { privateKey, publicKey } = await generateKeyPair('ES256', { extractable: true })
  privatePem = await exportPKCS8(privateKey)
  publicPem = await exportSPKI(publicKey)
  appleKey = (await generateKeyPair('ES256')).privateKey
})

beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
  for (const [k, v] of Object.entries(ENV())) vi.stubEnv(k, v)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('appleClientSecret', () => {
  it('is an ES256 JWT from the SIWA key: iss team, sub the app, aud Apple, minted for minutes, not months', async () => {
    const secret = await appleClientSecret(ENV(), NOW)

    expect(decodeProtectedHeader(secret)).toMatchObject({ alg: 'ES256', kid: 'KEYID12345' })
    const { payload } = await jwtVerify(secret, await importSPKI(publicPem, 'ES256'), {
      issuer: 'TEAMID1234',
      subject: 'dev.myhumblecoder.nailspa',
      audience: 'https://appleid.apple.com',
      currentDate: NOW,
    })
    expect(payload.iat).toBe(NOW_S)
    expect(payload.exp! - payload.iat!).toBeLessThanOrEqual(10 * 60)
  })
})

describe('appleRevoke.revoke (real)', () => {
  it('exchanges the code for a refresh token, then revokes it: two form POSTs to Apple', async () => {
    fetchMock.mockResolvedValueOnce(await exchanged()).mockResolvedValueOnce(new Response(null, { status: 200 }))

    await expect(appleRevoke.revoke('c-123', NOW, SUB)).resolves.toEqual({ ok: true })

    expect(fetchMock).toHaveBeenCalledTimes(2)
    const [tokenUrl, tokenInit] = fetchMock.mock.calls[0]
    expect(String(tokenUrl)).toBe('https://appleid.apple.com/auth/token')
    expect(tokenInit?.method).toBe('POST')
    expect(new Headers(tokenInit?.headers).get('content-type')).toBe('application/x-www-form-urlencoded')
    const tokenForm = form(tokenInit)
    expect(tokenForm).toMatchObject({ client_id: 'dev.myhumblecoder.nailspa', code: 'c-123', grant_type: 'authorization_code' })
    await expect(jwtVerify(tokenForm.client_secret, await importSPKI(publicPem, 'ES256'), { currentDate: NOW })).resolves.toBeTruthy()

    const [revokeUrl, revokeInit] = fetchMock.mock.calls[1]
    expect(String(revokeUrl)).toBe('https://appleid.apple.com/auth/revoke')
    expect(form(revokeInit)).toMatchObject({
      client_id: 'dev.myhumblecoder.nailspa',
      token: 'rt-1',
      token_type_hint: 'refresh_token',
      client_secret: tokenForm.client_secret,
    })
  })

  it('revokes the access token when Apple returns no refresh token', async () => {
    fetchMock.mockResolvedValueOnce(await exchanged(SUB, { access_token: 'at-1' })).mockResolvedValueOnce(new Response(null, { status: 200 }))

    await expect(appleRevoke.revoke('c-123', NOW, SUB)).resolves.toEqual({ ok: true })
    expect(form(fetchMock.mock.calls[1][1])).toMatchObject({ token: 'at-1', token_type_hint: 'access_token' })
  })

  it('an expired or used code is a failure named by Apple’s error code, and nothing is revoked', async () => {
    fetchMock.mockResolvedValueOnce(json(400, { error: 'invalid_grant', error_description: 'The code has expired or has been revoked.' }))

    await expect(appleRevoke.revoke('c-123', NOW, SUB)).resolves.toEqual({ ok: false, error: 'token_invalid_grant' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  describe('the exchanged token must belong to the account being deleted (#175)', () => {
    it('a code from another Apple ID (the phone switched Apple IDs) is sub_mismatch, and that grant is left alone', async () => {
      fetchMock.mockResolvedValueOnce(await exchanged('009999.someone-else.0001'))

      await expect(appleRevoke.revoke('c-123', NOW, SUB)).resolves.toEqual({ ok: false, error: 'sub_mismatch' })
      expect(fetchMock).toHaveBeenCalledTimes(1)
    })

    it('no id_token in the answer: nothing proves whose grant it is, so nothing is revoked', async () => {
      fetchMock.mockResolvedValueOnce(await exchanged(null))

      await expect(appleRevoke.revoke('c-123', NOW, SUB)).resolves.toEqual({ ok: false, error: 'id_token_missing' })
      expect(fetchMock).toHaveBeenCalledTimes(1)
    })

    it.each([
      ['not a JWT', async () => 'not-a-jwt'],
      ['a JWT with no sub', async () => idToken({})],
      ['a JWT whose sub is not a string', async () => idToken({ sub: 42 })],
      ['not a string', async () => 12345],
    ])('a bad id_token (%s) is id_token_invalid, and nothing is revoked', async (_, make) => {
      fetchMock.mockResolvedValueOnce(json(200, { refresh_token: 'rt-1', id_token: await make() }))

      await expect(appleRevoke.revoke('c-123', NOW, SUB)).resolves.toEqual({ ok: false, error: 'id_token_invalid' })
      expect(fetchMock).toHaveBeenCalledTimes(1)
    })

    it('never puts either sub in the error', async () => {
      fetchMock.mockResolvedValueOnce(await exchanged('009999.someone-else.0001'))
      const { ok, error } = await appleRevoke.revoke('c-123', NOW, SUB)
      // Without this, a revoke that wrongly succeeded (error undefined) would pass.
      expect(ok).toBe(false)
      expect(error).not.toContain(SUB)
      expect(error).not.toContain('someone-else')
    })
  })

  it('a refused revoke is a failure with its status', async () => {
    fetchMock.mockResolvedValueOnce(await exchanged(SUB, { refresh_token: 'rt-1' })).mockResolvedValueOnce(json(400, { error: 'invalid_client' }))

    await expect(appleRevoke.revoke('c-123', NOW, SUB)).resolves.toEqual({ ok: false, error: 'revoke_invalid_client' })
  })

  it('never throws: a network error or a 5xx is a failure the caller records (ADR 0041: deletion goes on)', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'))
    await expect(appleRevoke.revoke('c-123', NOW, SUB)).resolves.toEqual({ ok: false, error: 'network' })

    fetchMock.mockResolvedValueOnce(new Response('<html>oops</html>', { status: 503 }))
    await expect(appleRevoke.revoke('c-123', NOW, SUB)).resolves.toEqual({ ok: false, error: 'token_503' })
  })

  it('never puts the code or a token in the error', async () => {
    fetchMock.mockResolvedValueOnce(json(400, { error: 'invalid_grant c-123 rt-1' }))
    const result = await appleRevoke.revoke('c-123', NOW, SUB)
    expect(result.ok).toBe(false)
    expect(result.error).not.toContain('c-123')
  })

  it('is not_configured without its variables, before any request', async () => {
    vi.stubEnv('AUTH_APPLE_PRIVATE_KEY', '')
    await expect(appleRevoke.revoke('c-123', NOW, SUB)).resolves.toEqual({ ok: false, error: 'not_configured' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('is key_invalid for a key that does not parse, before any request', async () => {
    vi.stubEnv('AUTH_APPLE_PRIVATE_KEY', 'not a key')
    await expect(appleRevoke.revoke('c-123', NOW, SUB)).resolves.toEqual({ ok: false, error: 'key_invalid' })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('missingAppleRevokeEnv', () => {
  it('names each missing variable, and keeps the names architecture §8.4 already uses', () => {
    expect(APPLE_REVOKE_ENV).toEqual(['AUTH_APPLE_KEY_ID', 'AUTH_APPLE_PRIVATE_KEY', 'APNS_TEAM_ID', 'AUTH_APPLE_BUNDLE_ID'])
    expect(missingAppleRevokeEnv(ENV())).toEqual([])
    expect(missingAppleRevokeEnv({ ...ENV(), APNS_TEAM_ID: ' ' })).toEqual(['APNS_TEAM_ID'])
  })
})

describe('fakeAppleRevoke', () => {
  beforeEach(() => clear())

  it('records a revoke in the dev outbox and calls nobody', async () => {
    await expect(fakeAppleRevoke.revoke('c-123', NOW, SUB)).resolves.toEqual({ ok: true })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(list()).toEqual([expect.objectContaining({ kind: 'revoke', to: 'appleid.apple.com' })])
    // The code is single-use and worthless after this, but it is still not shown.
    expect(list()[0].body).not.toContain('c-123')
  })

  it(`refuses the code "${FAKE_REVOKE_FAIL_CODE}", so the failure path runs locally`, async () => {
    await expect(fakeAppleRevoke.revoke(FAKE_REVOKE_FAIL_CODE, NOW, SUB)).resolves.toEqual({ ok: false, error: 'token_invalid_grant' })
    expect(list()).toEqual([])
  })

  it(`treats the code "${FAKE_REVOKE_OTHER_APPLE_ID_CODE}" as another Apple ID's, so the sub_mismatch path runs locally (#175)`, async () => {
    await expect(fakeAppleRevoke.revoke(FAKE_REVOKE_OTHER_APPLE_ID_CODE, NOW, SUB)).resolves.toEqual({ ok: false, error: 'sub_mismatch' })
    expect(list()).toEqual([])
  })
})
