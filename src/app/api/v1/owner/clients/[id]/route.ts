import { requireOwner } from '@/lib/authz'
import { getClient } from '@/lib/clients'

/**
 * One client → `{client}`: the list row's fields plus pauseClearedAt,
 * invitedBy, invitees, private notes, every visit, and the vouchers when they
 * joined via request (ADR 0070). Not a client → 404.
 */
export async function GET(request: Request, ctx: RouteContext<'/api/v1/owner/clients/[id]'>) {
  const user = await requireOwner(request)
  if (user instanceof Response) return user

  const { id } = await ctx.params
  const client = await getClient(id)
  if (!client) return Response.json({ error: 'not_found', message: "We couldn't find that client." }, { status: 404 })
  return Response.json({ client }, { headers: { 'cache-control': 'private, no-store' } })
}
