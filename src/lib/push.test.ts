import { describe, it, expect, beforeAll, beforeEach } from 'vitest'
import { generateKeyPairSync, createVerify, type KeyObject } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  APNS_ENV_VARS,
  apnsHost,
  buildApnsRequest,
  buildProviderToken,
  providerToken,
  readApnsConfig,
  resetPushTokenCache,
} from './push'

// The send itself, over HTTP/2 against a local server, is tested through the
// provider in src/lib/providers/apns.test.ts: node:http2 stays inside the
// seam (eslint.config.mjs), tests included.

// The provider token is the whole of APNs authentication, so it is verified
// against a real signature rather than snapshotted.

let privateKeyPem: string
let publicKey: KeyObject

beforeAll(() => {
  const { privateKey, publicKey: pub } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
  publicKey = pub
})

const NOW = Date.UTC(2026, 8, 2, 12, 0, 0)

function config() {
  return { keyId: 'ABC1234567', teamId: 'S84D3BXRYL', privateKeyPem }
}

function decode(segment: string) {
  return JSON.parse(Buffer.from(segment, 'base64url').toString())
}

describe('buildProviderToken', () => {
  it('sets the ES256 header with the key id Apple looks up', () => {
    const [header] = buildProviderToken(config(), NOW).split('.')

    expect(decode(header)).toEqual({ alg: 'ES256', kid: 'ABC1234567' })
  })

  it('claims the team as issuer with a second-precision iat', () => {
    const [, payload] = buildProviderToken(config(), NOW).split('.')

    expect(decode(payload)).toEqual({ iss: 'S84D3BXRYL', iat: Math.floor(NOW / 1000) })
  })

  it('produces a signature Apple can verify', () => {
    const token = buildProviderToken(config(), NOW)
    const [header, payload, signature] = token.split('.')

    const verified = createVerify('sha256')
      .update(`${header}.${payload}`)
      .verify(
        // ieee-p1363, not the DER default — Apple rejects a DER signature, and
        // reports it as an auth failure, so the error blames the key.
        { key: publicKey, dsaEncoding: 'ieee-p1363' },
        Buffer.from(signature, 'base64url')
      )

    expect(verified).toBe(true)
  })

  it('does not verify under the DER encoding, proving ieee-p1363 is in use', () => {
    const token = buildProviderToken(config(), NOW)
    const [header, payload, signature] = token.split('.')

    const verifiedAsDer = createVerify('sha256')
      .update(`${header}.${payload}`)
      .verify({ key: publicKey, dsaEncoding: 'der' }, Buffer.from(signature, 'base64url'))

    expect(verifiedAsDer).toBe(false)
  })

  it('accepts a PEM whose newlines were escaped by the env var round trip', () => {
    // Vercel env vars carry the .p8 as a single line with literal \n.
    const escaped = privateKeyPem.replace(/\n/g, '\\n')

    expect(() =>
      buildProviderToken({ ...config(), privateKeyPem: escaped.replace(/\\n/g, '\n') }, NOW)
    ).not.toThrow()
  })
})

const TOKEN = 'a1b2c3d4'.repeat(8)
const message = { title: 'Booked', body: 'Tue 1 Dec, 10:00', route: '/bookings/bk1' }

function fullConfig() {
  return { ...config(), bundleId: 'dev.myhumblecoder.nailspa' }
}

describe('apnsHost: chosen per token, never from a global variable (S11.1)', () => {
  it('sends a sandbox token to the sandbox host', () => {
    expect(apnsHost('sandbox')).toBe('https://api.sandbox.push.apple.com')
  })

  it('sends a production token to the production host', () => {
    expect(apnsHost('production')).toBe('https://api.push.apple.com')
  })

  it('treats anything else as production, the column default', () => {
    expect(apnsHost('')).toBe('https://api.push.apple.com')
  })
})

describe('buildApnsRequest', () => {
  it('puts route top level beside aps, and the alert in aps', () => {
    const req = buildApnsRequest({ token: TOKEN, apnsEnv: 'sandbox' }, message, fullConfig(), 'jwt')

    expect(JSON.parse(req.body)).toEqual({
      aps: { alert: { title: 'Booked', body: 'Tue 1 Dec, 10:00' }, sound: 'default' },
      route: '/bookings/bk1',
    })
  })

  it('carries thread-id in aps and the collapse id as the apns-collapse-id header', () => {
    const req = buildApnsRequest(
      { token: TOKEN, apnsEnv: 'production' },
      { ...message, threadId: 'request', collapseId: 'briefing:2026-12-01' },
      fullConfig(),
      'jwt'
    )

    expect(JSON.parse(req.body).aps['thread-id']).toBe('request')
    expect(req.headers['apns-collapse-id']).toBe('briefing:2026-12-01')
  })

  it('sends no collapse id header without one, and none Apple would refuse (over 64 bytes)', () => {
    const none = buildApnsRequest({ token: TOKEN, apnsEnv: 'sandbox' }, message, fullConfig(), 'jwt')
    const long = buildApnsRequest(
      { token: TOKEN, apnsEnv: 'sandbox' },
      { ...message, collapseId: 'x'.repeat(65) },
      fullConfig(),
      'jwt'
    )

    expect(none.headers).not.toHaveProperty('apns-collapse-id')
    expect(long.headers).not.toHaveProperty('apns-collapse-id')
  })

  it("addresses the token on the host for its environment, as an alert for the app's topic", () => {
    const req = buildApnsRequest({ token: TOKEN, apnsEnv: 'sandbox' }, message, fullConfig(), 'jwt')

    expect(req.origin).toBe('https://api.sandbox.push.apple.com')
    expect(req.headers).toMatchObject({
      ':method': 'POST',
      ':path': `/3/device/${TOKEN}`,
      authorization: 'bearer jwt',
      'apns-topic': 'dev.myhumblecoder.nailspa',
      'apns-push-type': 'alert',
    })
  })
})

describe('readApnsConfig', () => {
  const env = () => ({
    APNS_KEY_ID: 'ABC1234567',
    APNS_TEAM_ID: 'S84D3BXRYL',
    // As Vercel holds it: one line, newlines escaped.
    APNS_PRIVATE_KEY: privateKeyPem.replace(/\n/g, '\\n'),
    APNS_BUNDLE_ID: 'dev.myhumblecoder.nailspa',
  })

  it('reads the four variables the production build checks, unescaping the key', () => {
    expect(APNS_ENV_VARS).toEqual(['APNS_KEY_ID', 'APNS_TEAM_ID', 'APNS_PRIVATE_KEY', 'APNS_BUNDLE_ID'])
    expect(readApnsConfig(env())).toEqual(fullConfig())
  })

  it("matches the production build's list, which can't import it (scripts/vercel-build.mjs)", () => {
    const script = readFileSync(join(process.cwd(), 'scripts/vercel-build.mjs'), 'utf8')
    const listed = script.match(/const APNS_ENV = \[([^\]]*)\]/)?.[1]

    expect(listed?.match(/'[A-Z_]+'/g)?.map((s) => s.slice(1, -1))).toEqual([...APNS_ENV_VARS])
  })

  it.each(['APNS_KEY_ID', 'APNS_TEAM_ID', 'APNS_PRIVATE_KEY', 'APNS_BUNDLE_ID'])('is null without %s', (name) => {
    expect(readApnsConfig({ ...env(), [name]: ' ' })).toBeNull()
  })

  it('no longer reads APNS_ENVIRONMENT: the token says which host', () => {
    expect(readApnsConfig({ ...env(), APNS_ENVIRONMENT: 'sandbox' })).not.toHaveProperty('host')
  })
})

describe('providerToken: cached for under an hour', () => {
  beforeEach(() => resetPushTokenCache())

  it('reuses one token for 50 minutes, then mints a new one', () => {
    const first = providerToken(config(), NOW)

    expect(providerToken(config(), NOW + 49 * 60_000)).toBe(first)
    expect(providerToken(config(), NOW + 50 * 60_000)).not.toBe(first)
  })

  it('mints a new token for a different key', () => {
    const first = providerToken(config(), NOW)

    expect(providerToken({ ...config(), keyId: 'OTHER12345' }, NOW)).not.toBe(first)
  })
})
