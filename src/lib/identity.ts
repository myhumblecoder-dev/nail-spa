import { createLocalJWKSet, createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose'
import { devToolsEnabled } from '@/lib/devTools'

// The one ID-token verifier (ADR 0026, architecture §2.2): native Apple and
// Google today, the web callbacks later. Signature, issuer, audience and exp
// are all checked by jose; we never redeem a code and hold no provider secret.

export type Provider = 'apple' | 'google'

export type VerifiedIdentity = {
  provider: Provider
  sub: string
  email?: string
  emailVerified?: boolean
}

// Google issues both spellings (its docs say to accept either).
const ISSUERS: Record<Provider, string[]> = {
  apple: ['https://appleid.apple.com'],
  google: ['https://accounts.google.com', 'accounts.google.com'],
}

const JWKS_URLS: Record<Provider, URL> = {
  apple: new URL('https://appleid.apple.com/auth/keys'),
  google: new URL('https://www.googleapis.com/oauth2/v3/certs'),
}

// Module-level so the key set is cached across requests in a warm instance;
// jose refetches only on an unknown kid (keys rotate) or after its cooldown.
const remote: Record<Provider, JWTVerifyGetKey> = {
  apple: createRemoteJWKSet(JWKS_URLS.apple),
  google: createRemoteJWKSet(JWKS_URLS.google),
}

/**
 * The key set to verify `provider`'s tokens against. Local dev may set
 * AUTH_JWKS_OVERRIDE to the testkit's public JWKS (identity.testkit.ts) so
 * test-signed tokens verify with no network; only when devToolsEnabled(),
 * which no Vercel build is (ADR 0058, 0080). Read per call, like every dev
 * switch, so the running server's environment decides.
 */
export function jwksFor(provider: Provider): JWTVerifyGetKey {
  const override = process.env.AUTH_JWKS_OVERRIDE
  if (override && devToolsEnabled()) return createLocalJWKSet(JSON.parse(override))
  return remote[provider]
}

/**
 * Thrown for every rejected token. Its message is always `invalid_token`, so
 * echoing it can never tell a caller why; `reason` is for server logs only.
 */
export class InvalidIdTokenError extends Error {
  constructor(readonly reason: string) {
    super('invalid_token')
    this.name = 'InvalidIdTokenError'
  }
}

/**
 * Verifies a provider ID token for one expected audience: the Bundle ID for
 * native Apple, the iOS client ID for native Google (architecture §2.2).
 * `nonce`, when given, must equal the token's claim exactly (web flows).
 * `deps.jwks` replaces the key set in tests.
 */
export async function verifyIdToken(
  provider: Provider,
  token: string,
  { aud, nonce }: { aud: string; nonce?: string },
  deps: { jwks?: JWTVerifyGetKey } = {}
): Promise<VerifiedIdentity> {
  // An unset audience must never mean "any audience".
  if (!aud) throw new InvalidIdTokenError('no expected audience configured')

  let payload
  try {
    ;({ payload } = await jwtVerify(token, deps.jwks ?? jwksFor(provider), {
      issuer: ISSUERS[provider],
      audience: aud,
      // Both providers sign with RS256; pinning it shuts out alg confusion.
      algorithms: ['RS256'],
      requiredClaims: ['exp', 'sub'],
    }))
  } catch (error) {
    throw new InvalidIdTokenError((error as { code?: string }).code ?? (error as Error).name ?? 'verify_failed')
  }

  if (typeof payload.sub !== 'string' || payload.sub === '') throw new InvalidIdTokenError('no subject')
  if (nonce !== undefined && payload.nonce !== nonce) throw new InvalidIdTokenError('nonce mismatch')

  const identity: VerifiedIdentity = { provider, sub: payload.sub }
  if (typeof payload.email === 'string' && payload.email !== '') identity.email = payload.email
  // Apple sends email_verified as a boolean in some responses and "true" in others.
  if (payload.email_verified !== undefined) {
    identity.emailVerified = payload.email_verified === true || payload.email_verified === 'true'
  }
  return identity
}
