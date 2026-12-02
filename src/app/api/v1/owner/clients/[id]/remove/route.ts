import { requireOwner } from '@/lib/authz'
import { removeClient } from '@/lib/removal'

/**
 * Remove and block (architecture §5.5) → `200 {client: {id, status, removedAt},
 * cancelled: [{id, date}]}`. The owner herself → `400 cannot_remove_owner`;
 * not a client → 404. Already removed → 200 that changes and sends nothing.
 */
export async function POST(request: Request, ctx: RouteContext<'/api/v1/owner/clients/[id]/remove'>) {
  const user = await requireOwner(request)
  if (user instanceof Response) return user

  const { id } = await ctx.params
  const result = await removeClient(id)
  if (!result.ok) return Response.json({ error: result.error, message: result.message }, { status: result.status })
  return Response.json({ client: result.client, cancelled: result.cancelled })
}
