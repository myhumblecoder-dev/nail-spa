import { createHash, randomBytes } from 'node:crypto'
import { prisma } from '@/lib/db'
import { now } from '@/lib/clock'

// Native and web clients share one Session table rather than carrying a
// second credential format. One revocation path, one expiry rule, and a
// signed-out phone is a deleted row — same as a signed-out browser.
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000

// 64 hex chars (256 bits). Session tokens are bearer credentials with no
// second factor, so they get 256 bits of entropy.
const TOKEN_BYTES = 32

// Only the hash is stored, so a leaked database read cannot be replayed as a
// sign-in. sha256 without a salt is enough: the token is 256 random bits, not
// a password, so there is nothing to brute-force.
export function hashToken(token: string) {
  return createHash('sha256').update(token).digest('hex')
}

function bearerToken(request: Request) {
  const header = request.headers.get('authorization')
  if (!header?.startsWith('Bearer ')) return null
  return header.slice('Bearer '.length).trim() || null
}

export async function createBearerSession(userId: string) {
  const sessionToken = randomBytes(TOKEN_BYTES).toString('hex')
  const expires = new Date(now().getTime() + SESSION_TTL_MS)

  await prisma.session.create({ data: { tokenHash: hashToken(sessionToken), userId, expires } })

  return { sessionToken, expires }
}

// ---- One session, two carriers (ADR 0027) -----------------------------------

// Safari will not store a Secure cookie from http://localhost, so local dev
// drops Secure there, and with it the __Host- prefix (which requires Secure).
// Everywhere else, including an unset APP_URL, the cookie is Secure and
// __Host-: the browser then refuses one set by a subdomain or with a Domain,
// so nothing else on the domain can plant or shadow a session (ADR 0073).
function localHttp() {
  return /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/.test(process.env.APP_URL ?? '')
}

/** `ns_session` on local http, `__Host-ns_session` everywhere else. */
export function sessionCookieName() {
  return localHttp() ? 'ns_session' : '__Host-ns_session'
}

// Only the name this environment sets is read: in production a plain
// ns_session is ignored, since anything could have set it.
function cookieToken(request: Request) {
  const name = sessionCookieName()
  const header = request.headers.get('cookie')
  if (!header) return null
  for (const pair of header.split(';')) {
    const eq = pair.indexOf('=')
    if (eq > 0 && pair.slice(0, eq).trim() === name) return pair.slice(eq + 1).trim() || null
  }
  return null
}

/** Whether the request carries this environment's session cookie at all, live or dead. */
export function hasSessionCookie(request: Request) {
  return cookieToken(request) !== null
}

export type Via = 'bearer' | 'cookie'

// A present Authorization header decides on its own: a bad bearer token does
// not fall through to a cookie, so the app never ends up signed in as whoever
// last used the website on the same device.
function presentedToken(request: Request): { token: string; via: Via } | null {
  if (request.headers.has('authorization')) {
    const token = bearerToken(request)
    return token ? { token, via: 'bearer' } : null
  }
  const token = cookieToken(request)
  return token ? { token, via: 'cookie' } : null
}

/**
 * The user behind the request: `Authorization: Bearer` (iOS) first, then the
 * session cookie (web, `sessionCookieName()`), both resolving the same hashed
 * Session row. The one way any route learns who is calling.
 * `via` tells authz whether the Origin check applies (ADR 0029). Null for no
 * session, an unknown or expired one (whose row is deleted on the way), or a
 * deleted account.
 */
export async function authenticate(request: Request) {
  const presented = presentedToken(request)
  if (!presented) return null

  const session = await prisma.session.findUnique({
    where: { tokenHash: hashToken(presented.token) },
    include: { user: true },
  })
  if (!session) return null

  // Expiry is enforced here, not by a cleanup job, against the clock's "now",
  // so moving the dev clock past a session's expiry signs it out (ADR 0044).
  if (session.expires <= now()) {
    // deleteMany by id, not delete: a concurrent request may have removed it.
    await prisma.session.deleteMany({ where: { id: session.id } })
    return null
  }
  // Deletion removes every session (ADR 0040); this keeps a stray one from
  // signing anyone into a tombstone.
  if (session.user.status === 'DELETED') return null

  return { user: session.user, via: presented.via }
}

/** Signs out the session this request carries (bearer first, then cookie). */
export async function revokeSession(request: Request) {
  const presented = presentedToken(request)
  if (!presented) return 0

  const { count } = await prisma.session.deleteMany({ where: { tokenHash: hashToken(presented.token) } })
  return count
}

/** Removal and account deletion: every device and browser is signed out. */
export async function revokeAllSessions(userId: string) {
  const { count } = await prisma.session.deleteMany({ where: { userId } })
  return count
}

// Path=/ and no Domain are what __Host- demands; keep them for both names.
function cookieAttributes(maxAgeSeconds: number) {
  return ['HttpOnly', ...(localHttp() ? [] : ['Secure']), 'SameSite=Lax', 'Path=/', `Max-Age=${maxAgeSeconds}`]
}

/** `Set-Cookie` value carrying a session token to the website. */
export function sessionCookie(token: string) {
  return [`${sessionCookieName()}=${token}`, ...cookieAttributes(SESSION_TTL_MS / 1000)].join('; ')
}

/** `Set-Cookie` value that removes the website's session cookie. */
export function clearSessionCookie() {
  return [`${sessionCookieName()}=`, ...cookieAttributes(0)].join('; ')
}
