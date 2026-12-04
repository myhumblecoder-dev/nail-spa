import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest'
import { decodeProtectedHeader, exportPKCS8, exportSPKI, generateKeyPair, importSPKI, jwtVerify } from 'jose'
import { APPLE_REVOKE_ENV, appleClientSecret, appleRevoke, missingAppleRevokeEnv } from './appleRevoke'
import { FAKE_REVOKE_FAIL_CODE, fakeAppleRevoke } from './fake/appleRevoke'
import { clear, list } from '@/lib/outbox'

// Fetch is mocked: no test here reaches Apple. The key is generated per run,
// never committed, and the IDs are made-up shapes.
const fetchMock = vi.fn<typeof fetch>()

const NOW = new Date('2026-12-03T15:00:00Z')
const NOW_S = NOW.getTime() / 1000
let privatePem = ''
let publicPem = ''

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
    fetchMock
      .mockResolvedValueOnce(json(200, { access_token: 'at-1', refresh_token: 'rt-1', token_type: 'bearer', expires_in: 3600 }))
      .mockResolvedValueOnce(new Response(null, { status: 200 }))

    await expect(appleRevoke.revoke('c-123', NOW)).resolves.toEqual({ ok: true })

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
    fetchMock
      .mockResolvedValueOnce(json(200, { access_token: 'at-1', token_type: 'bearer' }))
      .mockResolvedValueOnce(new Response(null, { status: 200 }))

    await expect(appleRevoke.revoke('c-123', NOW)).resolves.toEqual({ ok: true })
    expect(form(fetchMock.mock.calls[1][1])).toMatchObject({ token: 'at-1', token_type_hint: 'access_token' })
  })

  it('an expired or used code is a failure named by Apple’s error code, and nothing is revoked', async () => {
    fetchMock.mockResolvedValueOnce(json(400, { error: 'invalid_grant', error_description: 'The code has expired or has been revoked.' }))

    await expect(appleRevoke.revoke('c-123', NOW)).resolves.toEqual({ ok: false, error: 'token_invalid_grant' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('a refused revoke is a failure with its status', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { refresh_token: 'rt-1' })).mockResolvedValueOnce(json(400, { error: 'invalid_client' }))

    await expect(appleRevoke.revoke('c-123', NOW)).resolves.toEqual({ ok: false, error: 'revoke_invalid_client' })
  })

  it('never throws: a network error or a 5xx is a failure the caller records (ADR 0041: deletion goes on)', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'))
    await expect(appleRevoke.revoke('c-123', NOW)).resolves.toEqual({ ok: false, error: 'network' })

    fetchMock.mockResolvedValueOnce(new Response('<html>oops</html>', { status: 503 }))
    await expect(appleRevoke.revoke('c-123', NOW)).resolves.toEqual({ ok: false, error: 'token_503' })
  })

  it('never puts the code or a token in the error', async () => {
    fetchMock.mockResolvedValueOnce(json(400, { error: 'invalid_grant c-123 rt-1' }))
    const result = await appleRevoke.revoke('c-123', NOW)
    expect(result.ok).toBe(false)
    expect(result.error).not.toContain('c-123')
  })

  it('is not_configured without its variables, before any request', async () => {
    vi.stubEnv('AUTH_APPLE_PRIVATE_KEY', '')
    await expect(appleRevoke.revoke('c-123', NOW)).resolves.toEqual({ ok: false, error: 'not_configured' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('is key_invalid for a key that does not parse, before any request', async () => {
    vi.stubEnv('AUTH_APPLE_PRIVATE_KEY', 'not a key')
    await expect(appleRevoke.revoke('c-123', NOW)).resolves.toEqual({ ok: false, error: 'key_invalid' })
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
    await expect(fakeAppleRevoke.revoke('c-123', NOW)).resolves.toEqual({ ok: true })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(list()).toEqual([expect.objectContaining({ kind: 'revoke', to: 'appleid.apple.com' })])
    // The code is single-use and worthless after this, but it is still not shown.
    expect(list()[0].body).not.toContain('c-123')
  })

  it(`refuses the code "${FAKE_REVOKE_FAIL_CODE}", so the failure path runs locally`, async () => {
    await expect(fakeAppleRevoke.revoke(FAKE_REVOKE_FAIL_CODE, NOW)).resolves.toEqual({ ok: false, error: 'token_invalid_grant' })
    expect(list()).toEqual([])
  })
})
