import { requireOwner } from '@/lib/authz'
import { addDays } from '@/lib/booking'
import { MAX_RANGE_DAYS, ownerCalendar, studioToday } from '@/lib/ownerCalendar'
import { isStudioDate } from '@/lib/studioTime'

const noStore = { 'cache-control': 'private, no-store' }

/**
 * `?from&to` (both optional: today through the booking window) →
 * `{days: [{date, closed, closedNote?, booking?}], menuIssue}` for every date
 * in the range, past days included. `booking` carries the client's name
 * (owner-only). `menuIssue` (`no_services`, `none_fit_hours` or null) says why
 * clients can't book any day although her calendar looks open (ADR 0120).
 */
export async function GET(request: Request) {
  const user = await requireOwner(request)
  if (user instanceof Response) return user

  const params = new URL(request.url).searchParams
  const fromParam = params.get('from')
  const toParam = params.get('to')
  if ((fromParam !== null && !isStudioDate(fromParam)) || (toParam !== null && !isStudioDate(toParam))) {
    return Response.json(
      { error: 'invalid_date', message: 'Dates must be real dates written YYYY-MM-DD.' },
      { status: 400, headers: noStore },
    )
  }

  const { today, windowDays } = await studioToday()
  const from = fromParam ?? today
  const to = toParam ?? addDays(from, windowDays)
  if (to < from || to > addDays(from, MAX_RANGE_DAYS)) {
    return Response.json(
      { error: 'invalid_range', message: `Pick a range of up to ${MAX_RANGE_DAYS} days, from before to.` },
      { status: 400, headers: noStore },
    )
  }

  return Response.json(await ownerCalendar(from, to), { headers: noStore })
}
