import { requireSignedIn } from '@/lib/authz'
import { revokeSession, clearSessionCookie } from '@/lib/apiAuth'

/**
 * Signs out this session only: deletes its row (bearer or cookie) and clears
 * the website's cookie. Other devices stay signed in. A removed member may
 * sign out too (ADR 0074). A dead cookie sent from our own site is cleared on
 * the 401 (`clearDeadCookie`); nothing is cleared for another site.
 */
export async function POST(request: Request) {
  const user = await requireSignedIn(request, { allowRemoved: true, clearDeadCookie: true })
  if (user instanceof Response) return user

  await revokeSession(request)
  return Response.json({ ok: true }, { headers: { 'set-cookie': clearSessionCookie() } })
}
