import { createSign, createPrivateKey } from 'node:crypto'
import { connect as http2Connect, type ClientHttp2Session } from 'node:http2'
import { apnsPayload } from '@/lib/providers/apnsPayload'
import type { PushDevice, PushMessage } from '@/lib/providers/types'

// The real APNs sender (ADR 0050, ADR 0112). Only src/lib/providers/apns.ts
// imports it (eslint.config.mjs); everything else sends through
// getProviders().push.
//
// APNs is HTTP/2 only — Node's fetch cannot speak it, so this uses node:http2
// directly. That confines the module to the Node runtime (not Edge), which is
// where the cron route already runs.

// Apple rejects provider tokens older than one hour and also rejects tokens
// regenerated too often, so one token is minted and reused for 50 minutes.
const TOKEN_TTL_MS = 50 * 60 * 1000
// A send that hangs must not hold up the cron tick or a booking response.
const DEFAULT_TIMEOUT_MS = 10_000
// Apple refuses an `apns-collapse-id` over 64 bytes (400 BadCollapseId).
const COLLAPSE_ID_MAX_BYTES = 64

const APNS_HOSTS = {
  sandbox: 'https://api.sandbox.push.apple.com',
  production: 'https://api.push.apple.com',
} as const

/**
 * The variables the real sender needs, and the ones `scripts/vercel-build.mjs`
 * refuses a production build without (it can't import from src/lib, so it
 * repeats the list; `push.test.ts` pins that copy).
 */
export const APNS_ENV_VARS = ['APNS_KEY_ID', 'APNS_TEAM_ID', 'APNS_PRIVATE_KEY', 'APNS_BUNDLE_ID'] as const

export type ApnsConfig = {
  keyId: string
  teamId: string
  privateKeyPem: string
  bundleId: string
}

/**
 * The APNs config from the environment, or null when any variable is blank.
 * There is deliberately no host here: each token says which APNs it belongs
 * to (`DeviceToken.apnsEnv`), so one server pushes to Debug and TestFlight
 * builds alike, and the old global `APNS_ENVIRONMENT` is not read.
 */
export function readApnsConfig(env: Record<string, string | undefined>): ApnsConfig | null {
  const [keyId, teamId, privateKey, bundleId] = APNS_ENV_VARS.map((name) => env[name]?.trim())
  if (!keyId || !teamId || !privateKey || !bundleId) return null
  return {
    keyId,
    teamId,
    // The .p8 contents live in an env var, not a file: Vercel has no
    // persistent filesystem, and holds the key on one line, `\n`-escaped.
    privateKeyPem: privateKey.replace(/\\n/g, '\n'),
    bundleId,
  }
}

/**
 * The APNs host for a token. A sandbox token is only valid on the sandbox
 * host and a production token only on the production one; the wrong host
 * rejects it. Anything but `sandbox` is production, the column's default.
 */
export function apnsHost(apnsEnv: string): string {
  return apnsEnv === 'sandbox' ? APNS_HOSTS.sandbox : APNS_HOSTS.production
}

/**
 * Mints the ES256 provider token APNs authenticates with.
 *
 * `dsaEncoding: 'ieee-p1363'` is load-bearing. Node's DER default produces a
 * signature Apple rejects, and it rejects it as an authentication failure
 * rather than a malformed one — so the error blames the key, and the encoding
 * is the last thing anybody checks. `push.test.ts` asserts both directions,
 * that p1363 verifies and that DER does not, because nothing else would catch
 * a change back.
 */
export function buildProviderToken(config: Pick<ApnsConfig, 'keyId' | 'teamId' | 'privateKeyPem'>, now: number) {
  const header = { alg: 'ES256', kid: config.keyId }
  const payload = { iss: config.teamId, iat: Math.floor(now / 1000) }

  const encode = (obj: object) => Buffer.from(JSON.stringify(obj)).toString('base64url')
  const unsigned = `${encode(header)}.${encode(payload)}`

  const signature = createSign('sha256')
    .update(unsigned)
    .sign({ key: createPrivateKey(config.privateKeyPem), dsaEncoding: 'ieee-p1363' })

  return `${unsigned}.${Buffer.from(signature).toString('base64url')}`
}

let cached: { token: string; mintedAt: number; key: string } | null = null

export function resetPushTokenCache() {
  cached = null
}

/** The provider token for `config`, reused for 50 minutes (TOKEN_TTL_MS). */
export function providerToken(config: Pick<ApnsConfig, 'keyId' | 'teamId' | 'privateKeyPem'>, now: number): string {
  const key = `${config.teamId}.${config.keyId}`
  if (cached && cached.key === key && now - cached.mintedAt < TOKEN_TTL_MS) return cached.token

  const token = buildProviderToken(config, now)
  cached = { token, mintedAt: now, key }
  return token
}

/** Everything one send puts on the wire, built without any I/O. */
export function buildApnsRequest(device: PushDevice, message: PushMessage, config: ApnsConfig, bearer: string) {
  const collapse =
    message.collapseId && Buffer.byteLength(message.collapseId) <= COLLAPSE_ID_MAX_BYTES ? message.collapseId : null
  return {
    origin: apnsHost(device.apnsEnv),
    headers: {
      ':method': 'POST',
      ':path': `/3/device/${device.token}`,
      authorization: `bearer ${bearer}`,
      'apns-topic': config.bundleId,
      'apns-push-type': 'alert',
      ...(collapse ? { 'apns-collapse-id': collapse } : {}),
    },
    // `route` sits top level beside `aps` (ADR 0051): the app's notification
    // delegate hands it to the Router.
    body: JSON.stringify(apnsPayload(message)),
  }
}

/**
 * `reason` is Apple's one-word reason (`Unregistered`, `BadDeviceToken`),
 * when the body had one; nothing else from the answer is kept.
 */
export type PushResult = { ok: boolean; unregistered: boolean; status: number; reason?: string }

/** A send that got no answer. `code` is safe to store; the message names no token or key. */
export class ApnsSendError extends Error {
  constructor(readonly code: 'key_invalid' | 'timeout' | 'network') {
    super(`APNs send failed: ${code}`)
    this.name = 'ApnsSendError'
  }
}

type SendDeps = {
  config: ApnsConfig
  /** Real milliseconds since the epoch; see providerToken. */
  now?: number
  connect?: (authority: string) => ClientHttp2Session
  timeoutMs?: number
}

function reasonOf(body: string): string | undefined {
  try {
    const reason = JSON.parse(body)?.reason
    return typeof reason === 'string' && /^[A-Za-z]{1,64}$/.test(reason) ? reason : undefined
  } catch {
    return undefined
  }
}

/**
 * Sends one alert notification to one device, on the APNs host its token
 * belongs to.
 *
 * `unregistered` is the signal that matters operationally: APNs answers 410
 * when the app has been deleted, and that token must be dropped (notify.ts
 * does) or every later send wastes a request on a device that no longer
 * exists. Never logs the device token or the key.
 */
export async function sendPushNotification(
  device: PushDevice,
  message: PushMessage,
  {
    config,
    // Apple checks `iat` against real time, so this is the wall clock, not
    // clock.ts: a dev clock moved a day ahead would mint a token Apple refuses.
    now = Date.now(),
    connect = (authority) => http2Connect(authority),
    timeoutMs = DEFAULT_TIMEOUT_MS,
  }: SendDeps
): Promise<PushResult> {
  let bearer: string
  try {
    bearer = providerToken(config, now)
  } catch {
    throw new ApnsSendError('key_invalid')
  }

  const req = buildApnsRequest(device, message, config, bearer)
  const client = connect(req.origin)
  // Set when the send got no answer. A graceful close() waits for open
  // streams and the peer's goodbye, which a hung or broken connection never
  // sends, so the session would linger past the send; it is destroyed instead.
  let broken = false

  try {
    return await new Promise<PushResult>((resolve, reject) => {
      const fail = (code: 'timeout' | 'network') => () => {
        broken = true
        reject(new ApnsSendError(code))
      }
      client.on('error', fail('network'))

      const request = client.request(req.headers)
      request.setTimeout(timeoutMs, () => {
        broken = true
        request.close()
        reject(new ApnsSendError('timeout'))
      })

      let status = 0
      request.on('response', (headers) => {
        status = Number(headers[':status']) || 0
      })

      let body = ''
      request.setEncoding('utf8')
      request.on('data', (chunk) => {
        body += chunk
      })

      request.on('end', () => {
        const reason = reasonOf(body)
        if (status !== 200) console.error(`APNs send failed (${status}${reason ? ` ${reason}` : ''})`)
        // Apple refused the provider token itself: mint a fresh one next time
        // rather than reuse it until the cache expires.
        if (reason === 'ExpiredProviderToken' || reason === 'InvalidProviderToken') resetPushTokenCache()
        resolve({ ok: status === 200, unregistered: status === 410, status, ...(reason ? { reason } : {}) })
      })

      request.on('error', fail('network'))
      request.end(req.body)
    })
  } finally {
    if (broken) client.destroy()
    else client.close()
  }
}
