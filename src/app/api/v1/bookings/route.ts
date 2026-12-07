import { z } from 'zod'
import { requireMember } from '@/lib/authz'
import { createBooking, listBookings } from '@/lib/bookingService'
import { isStudioDate } from '@/lib/studioTime'

const Body = z.object({
  serviceId: z.string().min(1),
  date: z.string().refine(isStudioDate),
  startMinute: z.number().int().min(0).max(24 * 60 - 1),
})

/** `{upcoming, past}`: the caller's own bookings as `bookingDto`s. Never the address, only `canShowAddress` (ADR 0110). */
export async function GET(request: Request) {
  const user = await requireMember(request)
  if (user instanceof Response) return user

  return Response.json(await listBookings({ id: user.id, isDemo: user.isDemo }), { headers: { 'cache-control': 'private, no-store' } })
}

/**
 * `{serviceId, date, startMinute}` → `201 {booking}`, or `{error, message}`
 * with the refusal's status (409 `day_taken` on a lost race, ADR 0045).
 */
export async function POST(request: Request) {
  const user = await requireMember(request)
  if (user instanceof Response) return user

  const parsed = Body.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return Response.json(
      { error: 'invalid_body', message: 'Pick a day, a time and a service, then try again.' },
      { status: 400 },
    )
  }

  const result = await createBooking(user.id, parsed.data)
  if (!result.ok) return Response.json({ error: result.error, message: result.message }, { status: result.status })
  return Response.json({ booking: result.booking }, { status: 201 })
}
