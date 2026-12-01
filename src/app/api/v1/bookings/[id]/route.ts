import { z } from 'zod'
import { requireMember } from '@/lib/authz'
import { cancelBooking, changeBooking } from '@/lib/bookingService'
import { isStudioDate } from '@/lib/studioTime'

// Any of day, time and service; what is left out stays as it is.
const Change = z
  .object({
    serviceId: z.string().min(1).optional(),
    date: z.string().refine(isStudioDate).optional(),
    startMinute: z.number().int().min(0).max(24 * 60 - 1).optional(),
  })
  .refine((c) => c.serviceId !== undefined || c.date !== undefined || c.startMinute !== undefined)

/**
 * Change day, time or service → `200 {booking}`. Only the caller's own
 * booking: anyone else's id is the same 404 as a missing one. The old day
 * stays held until the new one is won.
 */
export async function PATCH(request: Request, ctx: RouteContext<'/api/v1/bookings/[id]'>) {
  const user = await requireMember(request)
  if (user instanceof Response) return user

  const { id } = await ctx.params
  const parsed = Change.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return Response.json(
      { error: 'invalid_body', message: 'Pick a new day, time or service, then try again.' },
      { status: 400 },
    )
  }

  const result = await changeBooking(user.id, id, parsed.data)
  if (!result.ok) return Response.json({ error: result.error, message: result.message }, { status: result.status })
  return Response.json({ booking: result.booking })
}

/** Cancel → `200 {booking}` (CANCELLED by CLIENT, the day freed). Not on the day itself. */
export async function DELETE(request: Request, ctx: RouteContext<'/api/v1/bookings/[id]'>) {
  const user = await requireMember(request)
  if (user instanceof Response) return user

  const { id } = await ctx.params
  const result = await cancelBooking(user.id, id)
  if (!result.ok) return Response.json({ error: result.error, message: result.message }, { status: result.status })
  return Response.json({ booking: result.booking })
}
