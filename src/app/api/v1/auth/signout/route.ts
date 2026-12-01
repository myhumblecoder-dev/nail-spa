import { requireSignedIn } from '@/lib/authz'
import { revokeSession, clearSessionCookie } from '@/lib/apiAuth'

// An unknown or expired cookie is cleared on the 401, or the browser keeps
// sending a dead session. Not on 403 bad_origin: another site must not be
// able to sign anyone out.
function clearingDeadCookie(refusal: Response) {
  if (refusal.status !== 401) return refusal
  return Response.json({ error: 'signed_out' }, { status: 401, headers: { 'set-cookie': clearSessionCookie() } })
}

/**
 * Signs out this session only: deletes its row (bearer or cookie) and clears
 * the website's cookie. Other devices stay signed in. A removed member may
 * sign out too (ADR 0074).
 */
export async function POST(request: Request) {
  const user = await requireSignedIn(request, { allowRemoved: true })
  if (user instanceof Response) return clearingDeadCookie(user)

  await revokeSession(request)
  return Response.json({ ok: true }, { headers: { 'set-cookie': clearSessionCookie() } })
}
