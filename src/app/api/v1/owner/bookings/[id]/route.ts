import { z } from 'zod'
import { requireOwner } from '@/lib/authz'
import { ownerUpdateBooking } from '@/lib/bookingService'

const Action = z.object({ action: z.enum(['cancel', 'complete', 'no_show', 'paid', 'unpaid']) })

/**
 * `{action: cancel|complete|no_show|paid|unpaid}` → `200 {booking}` (the
 * owner booking DTO). Illegal for where the visit is → `409 bad_transition`;
 * unknown id → `404 not_found`. Repeating the outcome a visit already has is
 * a 200 that changes and sends nothing (ADR 0083).
 */
export async function PATCH(request: Request, ctx: RouteContext<'/api/v1/owner/bookings/[id]'>) {
  const user = await requireOwner(request)
  if (user instanceof Response) return user

  const { id } = await ctx.params
  const parsed = Action.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return Response.json(
      { error: 'invalid_body', message: 'Pick cancel, complete, no-show, paid or unpaid.' },
      { status: 400 },
    )
  }

  const result = await ownerUpdateBooking(id, parsed.data.action)
  if (!result.ok) return Response.json({ error: result.error, message: result.message }, { status: result.status })
  return Response.json({ booking: result.booking })
}
