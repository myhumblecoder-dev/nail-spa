import { after } from 'next/server'
import { requireSignedIn } from '@/lib/authz'
import { now } from '@/lib/clock'
import { clientIp } from '@/lib/rateLimit'
import { parseJoinRequest, sendMemberAsks, submitJoinRequest, withdrawJoinRequest } from '@/lib/joinRequests'

const NO_STORE = { 'cache-control': 'private, no-store' }

/**
 * Request to join with the secret phrase and two members (architecture §5.4).
 * Always `202 {stage: "request_pending"}` from needs_door, whatever matched
 * (ADR 0037); another stage gets a 202 no-op with that stage. Past the
 * account's cap (ADR 0119) it is the same 202, and the request is FILTERED.
 * A malformed body is refused (`400 missing_fields` or `400 same_names`), and so is a
 * caller with no name yet (`409 needs_name`, about their own row only).
 */
export async function POST(request: Request) {
  const user = await requireSignedIn(request)
  if (user instanceof Response) return user

  const parsed = parseJoinRequest(await request.json().catch(() => null))
  if (!parsed.ok) return Response.json({ error: parsed.error }, { status: 400, headers: NO_STORE })

  const { stage, asks, needsName } = await submitJoinRequest(user, parsed.body, now(), clientIp(request))
  if (needsName) return Response.json({ error: 'needs_name' }, { status: 409, headers: NO_STORE })
  // Every path schedules the same callback; asking a member only after the
  // response keeps a send's latency from telling a right phrase from a wrong one.
  after(() => sendMemberAsks(asks))
  return Response.json({ stage }, { status: 202, headers: NO_STORE })
}

/**
 * Withdraw my pending request so I can send a corrected one (ADR 0119):
 * `200 {stage: "needs_door"}`, the same for a request confirming, with Yoyo
 * or filtered, and for a double tap with nothing left to withdraw. Refusals
 * depend on my own account only: `409 request_limit` once I have sent
 * JOIN_REQUEST_CAP requests (this one stays), `409 not_pending {stage}` at
 * any other stage (a decline is final), `401 signed_out`.
 */
export async function DELETE(request: Request) {
  const user = await requireSignedIn(request)
  if (user instanceof Response) return user

  const result = await withdrawJoinRequest(user.id)
  if (result.ok) return Response.json({ stage: result.stage }, { headers: NO_STORE })
  if (result.status === 401) return Response.json({ error: result.error }, { status: 401, headers: NO_STORE })
  const body =
    result.error === 'not_pending'
      ? { error: result.error, stage: result.stage, message: result.message }
      : { error: result.error, message: result.message }
  return Response.json(body, { status: result.status, headers: NO_STORE })
}
