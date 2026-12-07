import type { User } from '@prisma/client'
import { authenticate, clearSessionCookie, hasSessionCookie } from '@/lib/apiAuth'
import { getSettings } from '@/lib/settings'
import { admissionStage } from '@/lib/membership'

// The only three ways a route decides access (architecture §3, ADR 0036).
// Each returns the user or a ready Response, so a handler reads:
//
//   const user = await requireMember(request)
//   if (user instanceof Response) return user

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

// A refusal depends on who is asking, so no cache may keep or share it.
function refuse(
  status: 401 | 403,
  error: 'signed_out' | 'forbidden' | 'bad_origin',
  extraHeaders: Record<string, string> = {}
) {
  return Response.json({ error }, { status, headers: { 'cache-control': 'private, no-store', ...extraHeaders } })
}

function appOrigin() {
  try {
    return new URL(process.env.APP_URL ?? '').origin
  } catch {
    return null
  }
}

// ADR 0029: a cookie rides along on a cross-site form post; an Origin header
// equal to ours proves the website sent it. Unset APP_URL fails closed.
function originOk(request: Request) {
  const expected = appOrigin()
  return expected !== null && request.headers.get('origin') === expected
}

type SignedInOptions = {
  /** Let a REMOVED member through: only /me, sign-out and DELETE /me (ADR 0074). */
  allowRemoved?: boolean
  /**
   * Sign-out only: a 401 also clears the session cookie, so a browser stops
   * sending a dead one. Only when the request carried that cookie (and no
   * Authorization header) AND came from our own origin: a cross-site Lax form
   * POST arrives without the cookie, and the browser would apply a clearing
   * Set-Cookie to the visitor's live session.
   */
  clearDeadCookie?: boolean
}

/**
 * Signed in, before or after admission: phone, terms, invite redeem, join
 * request. A removed member is refused (403 forbidden) unless the route opts
 * in with `allowRemoved` — only `/me` (so the app can show the neutral
 * screen), sign-out and account deletion do (ADR 0074).
 */
export async function requireSignedIn(
  request: Request,
  { allowRemoved = false, clearDeadCookie = false }: SignedInOptions = {}
): Promise<User | Response> {
  const auth = await authenticate(request)
  if (!auth) {
    // With an Authorization header the cookie was never what was presented
    // (authenticate reads the header alone), so it is not known to be dead.
    if (clearDeadCookie && !request.headers.has('authorization') && hasSessionCookie(request) && originOk(request)) {
      return refuse(401, 'signed_out', { 'set-cookie': clearSessionCookie() })
    }
    return refuse(401, 'signed_out')
  }
  if (auth.via === 'cookie' && !SAFE_METHODS.has(request.method) && !originOk(request)) {
    return refuse(403, 'bad_origin')
  }
  if (auth.user.status === 'REMOVED' && !allowRemoved) return refuse(403, 'forbidden')
  return auth.user
}

/**
 * Signed in and at stage `active`. The stage, not just status, so new terms
 * lock an ACTIVE member out until they accept (ADR 0032, 0034). The join
 * request is irrelevant here: it only distinguishes stages of a PENDING user.
 */
export async function requireMember(request: Request): Promise<User | Response> {
  const user = await requireSignedIn(request)
  if (user instanceof Response) return user

  const { termsVersion } = await getSettings()
  if (admissionStage(user, null, termsVersion) !== 'active') return refuse(403, 'forbidden')
  return user
}

/** An active member whose role is OWNER. Every handler under api/v1/owner calls it. */
export async function requireOwner(request: Request): Promise<User | Response> {
  const user = await requireMember(request)
  if (user instanceof Response) return user
  if (user.role !== 'OWNER') return refuse(403, 'forbidden')
  return user
}
