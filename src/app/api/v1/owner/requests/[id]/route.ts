import { requireOwner } from '@/lib/authz'
import { now } from '@/lib/clock'
import { getOwnerRequest } from '@/lib/joinRequests'

const NO_STORE = { 'cache-control': 'private, no-store' }

/**
 * One card → `{request: {…card, phone, facts, summary, summaryIsAi}}`
 * (ux §4.6). Missing, or FILTERED (never Yoyo's to see, ADR 0003) → the same
 * `404 not_found`.
 */
export async function GET(request: Request, ctx: RouteContext<'/api/v1/owner/requests/[id]'>) {
  const user = await requireOwner(request)
  if (user instanceof Response) return user

  const { id } = await ctx.params
  const card = await getOwnerRequest(id, now())
  if (!card) {
    return Response.json(
      { error: 'not_found', message: "We couldn't find that request." },
      { status: 404, headers: NO_STORE },
    )
  }
  return Response.json({ request: card }, { headers: NO_STORE })
}
