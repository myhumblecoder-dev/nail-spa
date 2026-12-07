import { now } from '@/lib/clock'
import { clientIp, hit, INVITE_PREVIEW_LIMIT } from '@/lib/rateLimit'
import { previewInvite } from '@/lib/invites'

const NO_STORE = { 'cache-control': 'private, no-store' }

/**
 * `{code}` → `{valid:false}` or `{valid:true, inviterFirstName}` and nothing
 * else (ADR 0037): unknown, expired, used and revoked codes, and invites from
 * someone no longer a member, all answer the same bytes. Signed out on
 * purpose: the friend opens it from a text before signing in. POST so the
 * code stays out of access logs.
 */
export async function POST(request: Request) {
  const at = now()
  const { limit, windowMs, key } = INVITE_PREVIEW_LIMIT
  if (!(await hit(key(clientIp(request)), limit, windowMs, at)).allowed) {
    return Response.json(
      { error: 'too_many_requests', message: "That's a lot of tries. Please wait a while and try again." },
      { status: 429, headers: NO_STORE }
    )
  }

  const body = await request.json().catch(() => null)
  if (typeof body?.code !== 'string') {
    return Response.json({ error: 'invalid_body' }, { status: 400, headers: NO_STORE })
  }

  return Response.json(await previewInvite(body.code, at), { headers: NO_STORE })
}
