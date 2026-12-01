import { requireSignedIn } from '@/lib/authz'
import { revokeSession, clearSessionCookie } from '@/lib/apiAuth'

/**
 * Signs out this session only: deletes its row (bearer or cookie) and clears
 * the website's cookie. Other devices stay signed in.
 */
export async function POST(request: Request) {
  const user = await requireSignedIn(request)
  if (user instanceof Response) return user

  await revokeSession(request)
  return Response.json({ ok: true }, { headers: { 'set-cookie': clearSessionCookie() } })
}
