import { requireMember } from '@/lib/authz'
import { datesFor } from '@/lib/availability'
import { loadCalendar } from '@/lib/calendar'
import { isStudioDate } from '@/lib/studioTime'

/**
 * `?from&to&excludeBookingId` → `{dates: [{date, state}]}` for every date from
 * tomorrow to the window end, `from`/`to` clamped to it (ADR 0007, 0067).
 * `state` is bookable, closed or taken; never who holds a day.
 */
export async function GET(request: Request) {
  const user = await requireMember(request)
  if (user instanceof Response) return user

  const params = new URL(request.url).searchParams
  const from = params.get('from') ?? undefined
  const to = params.get('to') ?? undefined
  if ((from !== undefined && !isStudioDate(from)) || (to !== undefined && !isStudioDate(to))) {
    return Response.json(
      { error: 'invalid_date', message: 'Dates must be real dates written YYYY-MM-DD.' },
      { status: 400, headers: { 'cache-control': 'private, no-store' } },
    )
  }

  const calendar = await loadCalendar({ callerId: user.id, excludeBookingId: params.get('excludeBookingId') })
  return Response.json(
    { dates: datesFor({ ...calendar, from, to }) },
    { headers: { 'cache-control': 'private, no-store' } },
  )
}
