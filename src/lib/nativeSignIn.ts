import { randomBytes } from 'node:crypto'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { now } from '@/lib/clock'
import { createBearerSession, SESSION_TTL_MS } from '@/lib/apiAuth'
import { getSettings } from '@/lib/settings'
import { ME_SELECT, meDto, type MeUser } from '@/lib/dto'
import { InvalidIdTokenError, verifyIdToken, type Provider } from '@/lib/identity'
import { signInWithIdentity } from '@/lib/signIn'
import { SIGNIN_LIMIT, clientIp, hit } from '@/lib/rateLimit'

// The one handler behind POST /api/v1/auth/{apple,google} (architecture §2.2,
// §4): the iOS app posts the provider's ID token and gets our session token.
// The app holds no provider secret and neither do we.

const TOKEN = z.string().min(1).max(10_000)
// Apple sends the name to the app only on the first authorization; the app
// forwards whatever it has (possibly null) on every sign-in.
const FULL_NAME = z.string().max(200).nullish()

const ROUTES = {
  apple: { body: z.object({ identityToken: TOKEN, fullName: FULL_NAME }), field: 'identityToken', audEnv: 'AUTH_APPLE_BUNDLE_ID' },
  google: { body: z.object({ idToken: TOKEN, fullName: FULL_NAME }), field: 'idToken', audEnv: 'AUTH_GOOGLE_IOS_CLIENT_ID' },
} as const

const NO_STORE = { 'cache-control': 'private, no-store' }

function fail(status: number, error: string) {
  return Response.json({ error }, { status, headers: NO_STORE })
}

// What a blocked identity with no usable user is told (ADR 0078): the same
// shape and stage as a removed member's sign-in, built by the same meDto.
const NOBODY_REMOVED: MeUser = {
  id: '',
  name: null,
  role: 'CLIENT',
  status: 'REMOVED',
  phone: null,
  phoneVerifiedAt: null,
  termsVersion: null,
  depth: null,
  isDemo: false,
  bookingPaused: false,
  joinRequest: null,
}

export async function nativeSignIn(request: Request, provider: Provider): Promise<Response> {
  const route = ROUTES[provider]
  const at = now()

  // Counted first, so bad and garbage tokens use up the window too.
  const ip = clientIp(request)
  const limit = await hit(SIGNIN_LIMIT.key(ip), SIGNIN_LIMIT.limit, SIGNIN_LIMIT.windowMs, at)
  if (!limit.allowed) return fail(429, 'too_many_attempts')

  const parsed = route.body.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return fail(400, 'invalid_request')
  const token = (parsed.data as Record<string, string>)[route.field]
  const fullName = parsed.data.fullName

  const aud = process.env[route.audEnv]
  if (!aud) {
    console.error(`[auth/${provider}] ${route.audEnv} is not set; refusing every sign-in`)
    return fail(503, 'sign_in_unavailable')
  }

  let identity
  try {
    identity = await verifyIdToken(provider, token, { aud })
  } catch (error) {
    if (!(error instanceof InvalidIdTokenError)) throw error
    // The reason goes to our logs, never to the caller (ADR 0026).
    console.warn(`[auth/${provider}] rejected token: ${error.reason}`)
    return fail(401, 'invalid_token')
  }

  const [result, settings] = await Promise.all([signInWithIdentity(identity, { fullName }), getSettings()])

  if (result.kind === 'blocked') {
    // No user and no Session row: a random token that authenticates nothing,
    // so the response cannot be told apart by its shape (ADR 0037, 0069).
    const expires = new Date(at.getTime() + SESSION_TTL_MS)
    return Response.json(
      { token: randomBytes(32).toString('hex'), expires, me: meDto(NOBODY_REMOVED, settings) },
      { headers: NO_STORE }
    )
  }

  const { sessionToken, expires } = await createBearerSession(result.userId)
  const user = await prisma.user.findUnique({ where: { id: result.userId }, select: ME_SELECT })
  if (!user) throw new Error(`signed-in user ${result.userId} vanished`)

  return Response.json({ token: sessionToken, expires, me: meDto(user, settings) }, { headers: NO_STORE })
}
