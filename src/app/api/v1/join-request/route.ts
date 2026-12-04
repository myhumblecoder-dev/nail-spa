import { after } from 'next/server'
import { requireSignedIn } from '@/lib/authz'
import { now } from '@/lib/clock'
import { clientIp } from '@/lib/rateLimit'
import { parseJoinRequest, sendMemberAsks, submitJoinRequest } from '@/lib/joinRequests'

const NO_STORE = { 'cache-control': 'private, no-store' }

/**
 * Request to join with the secret phrase and two members (architecture §5.4).
 * Always `202 {stage: "request_pending"}` from needs_door, whatever matched
 * (ADR 0037); another stage gets a 202 no-op with that stage. A malformed
 * body is refused (`400 missing_fields` or `400 same_names`), and so is a
 * caller with no name yet (`409 needs_name`, about their own row only).
 */
export async function POST(request: Request) {
  const user = await requireSignedIn(request)
  if (user instanceof Response) return user

  const parsed = parseJoinRequest(await request.json().catch(() => null))
  if (!parsed.ok) return Response.json({ error: parsed.error }, { status: 400, headers: NO_STORE })

  const { stage, asks, needsName } = await submitJoinRequest(user, parsed.body, now(), clientIp(request))
  if (needsName) return Response.json({ error: 'needs_name' }, { status: 409, headers: NO_STORE })
  // Every path schedules the same callback; texting a member only after the
  // response keeps a send's latency from telling a right phrase from a wrong one.
  after(() => sendMemberAsks(asks))
  return Response.json({ stage }, { status: 202, headers: NO_STORE })
}
