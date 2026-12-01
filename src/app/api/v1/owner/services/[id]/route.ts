import { requireOwner } from '@/lib/authz'
import { updateService } from '@/lib/menu'

const NO_STORE = { 'cache-control': 'private, no-store' }

/**
 * Only the fields being changed, from `{name, priceCents, durationMinutes,
 * active, sortOrder}` → `200 {service}`; `400 invalid_service` (also for any
 * other field, e.g. `id`), `404 not_found`. There is no DELETE:
 * `active: false` takes a service off the menu. Bookings already made keep
 * their snapshot name, length and price (ADR 0046), and a deactivated
 * service's bookings stay booked (ADR 0085).
 */
export async function PATCH(request: Request, ctx: RouteContext<'/api/v1/owner/services/[id]'>) {
  const user = await requireOwner(request)
  if (user instanceof Response) return user

  const { id } = await ctx.params
  const result = await updateService(id, await request.json().catch(() => null))
  if (!result.ok) {
    return Response.json({ error: result.error, message: result.message }, { status: result.status, headers: NO_STORE })
  }
  return Response.json({ service: result.service }, { headers: NO_STORE })
}
