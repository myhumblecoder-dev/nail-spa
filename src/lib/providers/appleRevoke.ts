import { importPKCS8, SignJWT } from 'jose'
import type { AppleRevokeProvider, AppleRevokeResult } from './types'

// Sign in with Apple token revocation on account deletion (ADR 0041,
// architecture §10.5). The app sends a fresh `authorizationCode`; we exchange
// it at /auth/token and revoke what comes back at /auth/revoke. Both calls
// need a client secret: a JWT signed with the SIWA key (.p8). Apple lets that
// JWT live up to six months; we mint one per call for a few minutes, so there
// is nothing to rotate and nothing that silently expires.
//
// Plain fetch and form posts, like Twilio (ADR 0104): two requests don't
// justify an SDK, and fetch is what the tests mock.

type Env = Record<string, string | undefined>

const APPLE = 'https://appleid.apple.com'
const SECRET_TTL_S = 5 * 60
const TIMEOUT_MS = 10_000

/**
 * Names fixed by architecture §8.4. The client is the iOS app (its Bundle ID):
 * the code comes from `ASAuthorizationAppleIDCredential` in the app, and Apple
 * only accepts it from the client it was issued to.
 */
export const APPLE_REVOKE_ENV = ['AUTH_APPLE_KEY_ID', 'AUTH_APPLE_PRIVATE_KEY', 'APNS_TEAM_ID', 'AUTH_APPLE_BUNDLE_ID'] as const

type AppleRevokeConfig = { [K in (typeof APPLE_REVOKE_ENV)[number]]: string }

export function missingAppleRevokeEnv(env: Env): string[] {
  return APPLE_REVOKE_ENV.filter((name) => !env[name]?.trim())
}

/** The short-lived client-secret JWT Apple's token endpoints take as `client_secret`. */
export async function appleClientSecret(config: AppleRevokeConfig, now: Date): Promise<string> {
  // Vercel holds the .p8 on one line with its newlines escaped (§8.4).
  const key = await importPKCS8(config.AUTH_APPLE_PRIVATE_KEY.replace(/\\n/g, '\n'), 'ES256')
  const iat = Math.floor(now.getTime() / 1000)
  return new SignJWT({})
    .setProtectedHeader({ alg: 'ES256', kid: config.AUTH_APPLE_KEY_ID })
    .setIssuer(config.APNS_TEAM_ID)
    .setSubject(config.AUTH_APPLE_BUNDLE_ID)
    .setAudience(APPLE)
    .setIssuedAt(iat)
    .setExpirationTime(iat + SECRET_TTL_S)
    .sign(key)
}

async function post(path: string, params: Record<string, string>) {
  const res = await fetch(`${APPLE}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params).toString(),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null
  return { status: res.status, ok: res.ok, body }
}

/**
 * Apple's error names are fixed words (`invalid_grant`, `invalid_client`);
 * anything else (an HTML error page, an unexpected string) is reported by its
 * status alone, so no code or token can end up in a stored error.
 */
function failure(step: 'token' | 'revoke', res: { status: number; body: Record<string, unknown> | null }): AppleRevokeResult {
  const name = res.body?.error
  const known = typeof name === 'string' && /^[a-z_]{1,40}$/.test(name)
  return { ok: false, error: `${step}_${known ? name : res.status}` }
}

export const appleRevoke: AppleRevokeProvider = {
  async revoke(authorizationCode, now) {
    if (missingAppleRevokeEnv(process.env).length > 0) return { ok: false, error: 'not_configured' }
    const config = Object.fromEntries(APPLE_REVOKE_ENV.map((n) => [n, process.env[n]!.trim()])) as AppleRevokeConfig

    let clientSecret: string
    try {
      clientSecret = await appleClientSecret(config, now)
    } catch {
      return { ok: false, error: 'key_invalid' }
    }
    const client = { client_id: config.AUTH_APPLE_BUNDLE_ID, client_secret: clientSecret }

    try {
      const token = await post('/auth/token', { ...client, code: authorizationCode, grant_type: 'authorization_code' })
      if (!token.ok) return failure('token', token)

      // Revoking the refresh token ends the whole grant; an access token is
      // the fallback when Apple returned none.
      const refresh = token.body?.refresh_token
      const access = token.body?.access_token
      const [value, hint] =
        typeof refresh === 'string' ? [refresh, 'refresh_token'] : typeof access === 'string' ? [access, 'access_token'] : [null, null]
      if (!value || !hint) return { ok: false, error: 'token_missing' }

      const revoked = await post('/auth/revoke', { ...client, token: value, token_type_hint: hint })
      return revoked.ok ? { ok: true } : failure('revoke', revoked)
    } catch {
      return { ok: false, error: 'network' }
    }
  },
}
