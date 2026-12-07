import { requireMember } from '@/lib/authz'
import { datesFor, menuIssue } from '@/lib/availability'
import { loadCalendar } from '@/lib/calendar'
import { isStudioDate } from '@/lib/studioTime'

/**
 * `?from&to&excludeBookingId` → `{dates: [{date, state}], menuFits}` for every
 * date from tomorrow to the window end, `from`/`to` clamped to it (ADR 0007,
 * 0067). `state` is bookable, closed or taken; never who holds a day.
 * `menuFits` is false when no active service fits the day, which is why every
 * date is then closed: the app says Yoyo isn't taking bookings yet, not that
 * she is fully booked (ADR 0120). Only the flag, never the reason: a client
 * could work it out from /services and /studio anyway.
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
    { dates: datesFor({ ...calendar, from, to }), menuFits: menuIssue(calendar.services, calendar.settings) === null },
    { headers: { 'cache-control': 'private, no-store' } },
  )
}
