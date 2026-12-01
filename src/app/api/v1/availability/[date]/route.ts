import { requireMember } from '@/lib/authz'
import { dayState, startsFor } from '@/lib/availability'
import { loadCalendar } from '@/lib/calendar'
import { isStudioDate } from '@/lib/studioTime'

const NO_STORE = { 'cache-control': 'private, no-store' }

/**
 * `?excludeBookingId` → `{date, starts: [{minute, serviceIds}]}`: the day's
 * start times, each with the active services that end by close (ADR 0067).
 * A date that can't be booked, for whatever reason (today, past, closed,
 * taken, nothing on the menu fits, beyond the window, not a date), gets one
 * identical 404, so the answer never says more than "not this day".
 */
export async function GET(request: Request, ctx: RouteContext<'/api/v1/availability/[date]'>) {
  const user = await requireMember(request)
  if (user instanceof Response) return user

  const { date } = await ctx.params
  if (!isStudioDate(date)) return notBookable()

  const excludeBookingId = new URL(request.url).searchParams.get('excludeBookingId')
  const calendar = await loadCalendar({ callerId: user.id, excludeBookingId })
  if (dayState(date, calendar) !== 'bookable') return notBookable()

  return Response.json({ date, starts: startsFor(calendar.services, calendar.settings) }, { headers: NO_STORE })
}

// No-store like the 200: a day that was taken a minute ago may be free now.
function notBookable() {
  return Response.json({ error: 'not_bookable' }, { status: 404, headers: NO_STORE })
}
