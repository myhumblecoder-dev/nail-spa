import { pathToFileURL } from 'node:url'
import { SignJWT, importJWK, type JWK } from 'jose'

// Signs fake Apple and Google ID tokens for tests and for local curl runs
// (docs/local-testing.md, ADR 0080). The server accepts them only when
// AUTH_JWKS_OVERRIDE holds testJwks() AND devToolsEnabled() is true, which no
// Vercel build ever is.
//
// TEST ONLY. This private key is public in the repo on purpose: it is worth
// nothing wherever the override is off, and a fixed key means a developer's
// .env.local and the tests agree without generating anything. Never import
// this file from app code.

const TEST_KID = 'nail-spa-testkit-1'

const TEST_PRIVATE_JWK: JWK = {
  kty: 'RSA',
  n: 's5kssS72LVRE_XPVAwP9k01q4s8PJvQvDg13i1grH8bPDBIbALveyrykUHD8_5eanD0cguqBel_wwIEPIiBIrlEPKX3ElI8KoKwfl_hJLjGmRl1ycMJc8Hj2KZoZyAJzajhGeq_-xGrRwo49oUCBOQMjyk3irkNnO8BqYoSFULGwtDOrKIbrrPJjjsJoid1_Qw13JR5Ly2iWM8qNMgfEt9yq1MyB4KR7mpZ_bZT-OjnNxRvebd4vRGnuCP-Cb1s9vU6MU3pDVf4gB9IXQN-8RpqeJ2Qnj_oEaBUSpSGltq21_N_wlKBJ4u3E5oq2SLpwRic1uVcSk8fGgNfcU7dhrQ',
  e: 'AQAB',
  d: 'C1gL-h8Qvpk5iFbGKBwa6rBzpWLVvqyiwjz4hY0qoCWzEzybhwbW0jBrIoeYe15sjhzQDbbZOc0QjGA6f_nRDW2iSwkeHxIP5kko77TnjmrlaUFixpuIOkoxpjwND9STzKxES2CNc4OZvzOz0dkcsGix3Ifh3wbz4NLNBW8AarHLb_ovFx4QZZlkEKjzWT9lfjZeEL4tX9Xozmf722qoQmuJakOyAp-6dz4UJj_hcArnEU4-MWlu2sLIDqRaS1xBAH4ydxtd0OIJCsmUwJIYcy1JcOp4p3XGjSmzh732MSALvX9YhiMp8A6638yZWAnSBnJOYVnrz8IE7iTqsKXgsQ',
  p: '3mOGjvXTix0pDsO9kxDJ7CPkCLY4YzUaQV1zknShPIImDAQw-IiRejG_oZXNzGeC1N3qfGjmRbd20IrGF7Ur9CPkjfMxcmbvcQxhQRxWzO2WuP2iemmBB12EyFGmtyztQuSOREmboMt-hB1kFGjSlOJPchGZBj74ZcaTUkJmsGU',
  q: 'zr4J1wH9Vz6BtOTuIwsC5J_V1UWKd1ILYJlQQNB6b0g_fVbM7qeHLCUeRXDef3jV4xcp_iIOzwntKJlBXiEG6ZKJgV9GQSIGfnI75XCEyklqhEXuejoE-Eh75qtUONZcXVq7u5mr0W44nmohZdD9xsebOwC_PnmeA-v33S5Qw6k',
  dp: 'istGwZZ-7oXGiCZ1_IEv5KcJvL4tNw1_U2hFpxQPRTpdEIbVIWfqk37VAL4D8RxxNPVDUV4OyVgVWVYjB8zUn8x-6nDrXWEM81ssn3xWWBO4S8BQVWHfW39sTbFYAV6SvXrzp37hGFuonD_TpEE_nBgaSTDedl16ndpvO5mhiVk',
  dq: 'pfgh5h2Ox-9CKXpvQmqgk_FMtL3y_v86av4pUx8KazPQ5Eo-koijF2lk99I4jJTxADGkYIPu537MiP8fXvWcmv4srVNTDw7Fr9T9CKBfuhVeEXoijLTvMHLgJLn-DvLni3o_o8cmDCc0BNimnxo74Mx1bdSXswvnMrbIcSOxaqE',
  qi: 'YdkB_HxnEyRl0HjBLZgVLN8gmWAcmTGfHUbt0YFe0_g320csJeX3UX_kFShqR5W_K_987yA1JAHX0x4gj6lozpGEEddJ_b6pR918PQ36_SyT2EcTS_g4z_Z4yJh3oLVSOy5CHy0Vdr0nTF3Y_H5V4rFuOHIeOg40f_4QDr8z6Vc',
}

/** The public half, as the JWKS JSON that `AUTH_JWKS_OVERRIDE` takes. */
export function testJwks(): string {
  const { kty, n, e } = TEST_PRIVATE_JWK
  return JSON.stringify({ keys: [{ kty, n, e, kid: TEST_KID, alg: 'RS256', use: 'sig' }] })
}

export type TestProvider = 'apple' | 'google'

const ISSUERS: Record<TestProvider, string> = {
  apple: 'https://appleid.apple.com',
  google: 'https://accounts.google.com',
}

export type TestTokenOptions = {
  provider: TestProvider
  sub: string
  /** An array only to test that multi-audience tokens are refused. */
  aud: string | string[]
  /** Google's authorized party. */
  azp?: string
  email?: string
  emailVerified?: boolean | 'true' | 'false'
  nonce?: string
  /** Defaults to the provider's real issuer. */
  iss?: string
  /** Seconds until expiry; negative for an already expired token. Default 600. */
  expiresIn?: number
  /** Issue time. Default: the real time, which is what jose checks `exp` against. */
  now?: Date
}

/** An ID token shaped like the provider's, signed with the test key. */
export async function signTestIdToken(opts: TestTokenOptions): Promise<string> {
  const iat = Math.floor((opts.now ?? new Date()).getTime() / 1000)
  const claims: Record<string, unknown> = {}
  if (opts.email !== undefined) claims.email = opts.email
  if (opts.emailVerified !== undefined) claims.email_verified = opts.emailVerified
  if (opts.nonce !== undefined) claims.nonce = opts.nonce
  if (opts.azp !== undefined) claims.azp = opts.azp

  const key = await importJWK(TEST_PRIVATE_JWK, 'RS256')
  return new SignJWT(claims)
    .setProtectedHeader({ alg: 'RS256', kid: TEST_KID })
    .setIssuer(opts.iss ?? ISSUERS[opts.provider])
    .setAudience(opts.aud)
    .setSubject(opts.sub)
    .setIssuedAt(iat)
    .setExpirationTime(iat + (opts.expiresIn ?? 600))
    .sign(key)
}

// Local runs (docs/local-testing.md):
//   pnpm exec tsx src/lib/identity.testkit.ts jwks                 the AUTH_JWKS_OVERRIDE line for .env.local
//   pnpm exec tsx src/lib/identity.testkit.ts apple <sub> [email]  a token for AUTH_APPLE_BUNDLE_ID
//   pnpm exec tsx src/lib/identity.testkit.ts google <sub> [email] a token for AUTH_GOOGLE_IOS_CLIENT_ID
async function main([command, sub, email]: string[]) {
  if (command === 'jwks') {
    console.log(`AUTH_JWKS_OVERRIDE='${testJwks()}'`)
    return
  }
  if ((command === 'apple' || command === 'google') && sub) {
    const aud = command === 'apple' ? process.env.AUTH_APPLE_BUNDLE_ID : process.env.AUTH_GOOGLE_IOS_CLIENT_ID
    if (!aud) {
      console.error(`Set ${command === 'apple' ? 'AUTH_APPLE_BUNDLE_ID' : 'AUTH_GOOGLE_IOS_CLIENT_ID'} (e.g. via .env.local).`)
      process.exitCode = 1
      return
    }
    console.log(await signTestIdToken({ provider: command, sub, aud, email, emailVerified: email ? true : undefined }))
    return
  }
  console.error('usage: identity.testkit.ts jwks | apple <sub> [email] | google <sub> [email]')
  process.exitCode = 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main(process.argv.slice(2))
}
