import { requireOwner } from '@/lib/authz'
import { now } from '@/lib/clock'
import { decideRequest, parseDecision } from '@/lib/joinRequests'

/**
 * Yoyo approves or declines `{decision: "approve" | "decline"}` (no other
 * keys; no block option) → `200 {request}` with the decided card. From
 * `WITH_OWNER`, or early while `CONFIRMING` (ADR 0119; the card's
 * `canDecide`): `409 already_decided` after a decision, `409
 * requester_unavailable` when the requester is no longer waiting to join,
 * `404 not_found` for a missing, withdrawn or FILTERED request, `400
 * invalid_body` (ADR 0097). `not_ready` is no longer sent.
 */
export async function POST(request: Request, ctx: RouteContext<'/api/v1/owner/requests/[id]/decision'>) {
  const user = await requireOwner(request)
  if (user instanceof Response) return user

  const parsed = parseDecision(await request.json().catch(() => null))
  if (!parsed.ok) {
    return Response.json(
      { error: 'invalid_body', message: 'Choose approve or decline.' },
      { status: 400 },
    )
  }

  const { id } = await ctx.params
  const result = await decideRequest(id, parsed.decision, now())
  if (!result.ok) return Response.json({ error: result.error, message: result.message }, { status: result.status })
  return Response.json({ request: result.request })
}
