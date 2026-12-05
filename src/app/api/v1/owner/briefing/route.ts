import { requireOwner } from '@/lib/authz'
import { now } from '@/lib/clock'
import { getSettings } from '@/lib/settings'
import { isStudioDate, todayInStudio } from '@/lib/studioTime'
import { briefingDateAllowed, buildBriefing } from '@/lib/briefing'
import { briefingDate } from '@/lib/jobs/eveningBriefing'

const noStore = { 'cache-control': 'private, no-store' }

/**
 * Yoyo's evening briefing for `?date` (default: tomorrow, studio time) →
 * `{date, body, generatedAt, source, narration, notes: [{clientName, notes}]}`.
 * `narration` is the template summary of the day's facts and `source` is
 * always `template` (ADR 0111; both names kept for the app); `notes` are her
 * own, verbatim. `body` is both together, kept for older readers. Built on demand; up to
 * date for today onward, frozen for past dates; dates beyond the booking
 * window are refused (ADR 0102). Owner-only: it carries her private notes.
 */
export async function GET(request: Request) {
  const user = await requireOwner(request)
  if (user instanceof Response) return user

  const invalid = () =>
    Response.json(
      { error: 'invalid_date', message: 'Pick a real date written YYYY-MM-DD, no further ahead than the booking window.' },
      { status: 400, headers: noStore },
    )
  const param = new URL(request.url).searchParams.get('date')
  if (param !== null && !isStudioDate(param)) return invalid()

  const at = now()
  const { timezone, bookingWindowDays } = await getSettings()
  const date = param ?? briefingDate(at, timezone)
  if (!briefingDateAllowed(date, todayInStudio(at, timezone), bookingWindowDays)) return invalid()

  const b = await buildBriefing(date, at)
  return Response.json(
    {
      date: b.date,
      body: b.body,
      generatedAt: b.generatedAt.toISOString(),
      source: b.source,
      narration: b.narration,
      notes: b.notes.map((c) => ({ clientName: c.clientName, notes: c.notes })),
    },
    { headers: noStore },
  )
}
