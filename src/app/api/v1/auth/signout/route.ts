import { requireSignedIn } from '@/lib/authz'
import { revokeSession, clearSessionCookie } from '@/lib/apiAuth'
import { DEVICE_TOKEN_PATTERN, unregisterDeviceToken } from '@/lib/devices'

/**
 * Signs out this session only: deletes its row (bearer or cookie) and clears
 * the website's cookie. Other devices stay signed in. A removed member may
 * sign out too (ADR 0074). A dead cookie sent from our own site is cleared on
 * the 401 (`clearDeadCookie`); nothing is cleared for another site.
 *
 * An optional `{deviceToken}` also deletes that phone's token, only if it is
 * the caller's, so the phone stops getting this account's pushes. The body is
 * optional and never refuses a sign-out: a build that sends none, or a token
 * that isn't one, still signs out.
 */
export async function POST(request: Request) {
  const user = await requireSignedIn(request, { allowRemoved: true, clearDeadCookie: true })
  if (user instanceof Response) return user

  const body = await request.json().catch(() => null)
  const deviceToken = body?.deviceToken
  if (typeof deviceToken === 'string' && DEVICE_TOKEN_PATTERN.test(deviceToken)) {
    await unregisterDeviceToken(user.id, deviceToken.toLowerCase())
  }

  await revokeSession(request)
  return Response.json({ ok: true }, { headers: { 'set-cookie': clearSessionCookie() } })
}
