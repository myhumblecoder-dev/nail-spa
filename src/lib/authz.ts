import type { User } from '@prisma/client'
import { authenticate } from '@/lib/apiAuth'
import { getSettings } from '@/lib/settings'
import { admissionStage } from '@/lib/membership'

// The only three ways a route decides access (architecture §3, ADR 0036).
// Each returns the user or a ready Response, so a handler reads:
//
//   const user = await requireMember(request)
//   if (user instanceof Response) return user

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

function refuse(status: 401 | 403, error: 'signed_out' | 'forbidden' | 'bad_origin') {
  return Response.json({ error }, { status })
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

/** Signed in, any stage: `/me`, phone, terms, invite redeem, join request, sign-out. */
export async function requireSignedIn(request: Request): Promise<User | Response> {
  const auth = await authenticate(request)
  if (!auth) return refuse(401, 'signed_out')
  if (auth.via === 'cookie' && !SAFE_METHODS.has(request.method) && !originOk(request)) {
    return refuse(403, 'bad_origin')
  }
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
