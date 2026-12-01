import { requireOwner } from '@/lib/authz'
import { clearClientPause } from '@/lib/clients'

/**
 * Clear a no-show pause → `200 {client: {id, noShowCount: 0, bookingPaused:
 * false, pauseClearedAt}}`: both reset, a fresh start (ADR 0006, 0088). Not an
 * active client → 404.
 */
export async function POST(request: Request, ctx: RouteContext<'/api/v1/owner/clients/[id]/clear-pause'>) {
  const user = await requireOwner(request)
  if (user instanceof Response) return user

  const { id } = await ctx.params
  const client = await clearClientPause(id)
  if (!client) return Response.json({ error: 'not_found', message: "We couldn't find that client." }, { status: 404 })
  return Response.json({ client })
}
