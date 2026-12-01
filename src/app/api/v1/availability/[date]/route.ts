import { requireMember } from '@/lib/authz'
import { dayState, startsFor } from '@/lib/availability'
import { activeServices, loadCalendar } from '@/lib/calendar'
import { isStudioDate } from '@/lib/studioTime'

/**
 * `?excludeBookingId` → `{date, starts: [{minute, serviceIds}]}`: the day's
 * start times, each with the active services that end by close (ADR 0067).
 * A date that can't be booked, for whatever reason (today, past, closed,
 * taken, beyond the window, not a date), gets one identical 404, so the answer
 * never says more than "not this day".
 */
export async function GET(request: Request, ctx: RouteContext<'/api/v1/availability/[date]'>) {
  const user = await requireMember(request)
  if (user instanceof Response) return user

  const { date } = await ctx.params
  if (!isStudioDate(date)) return notBookable()

  const excludeBookingId = new URL(request.url).searchParams.get('excludeBookingId')
  const [calendar, services] = await Promise.all([
    loadCalendar({ callerId: user.id, excludeBookingId }),
    activeServices(),
  ])
  if (dayState(date, calendar) !== 'bookable') return notBookable()

  return Response.json(
    { date, starts: startsFor(services, calendar.settings) },
    { headers: { 'cache-control': 'private, no-store' } },
  )
}

function notBookable() {
  return Response.json({ error: 'not_bookable' }, { status: 404 })
}
