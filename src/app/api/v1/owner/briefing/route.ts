import { requireOwner } from '@/lib/authz'
import { now } from '@/lib/clock'
import { getSettings } from '@/lib/settings'
import { isStudioDate } from '@/lib/studioTime'
import { buildBriefing } from '@/lib/briefing'
import { briefingDate } from '@/lib/jobs/eveningBriefing'

const noStore = { 'cache-control': 'private, no-store' }

/**
 * Yoyo's evening briefing for `?date` (default: tomorrow, studio time) →
 * `{date, body, generatedAt, source}`. `body` is the narration followed by
 * her notes verbatim; `source` says whether the narration is the model's
 * (`ai`, shown labelled as a summary, ADR 0004) or the template's. Built on
 * demand when missing, and brought up to date when the day's facts or notes
 * changed since (ADR 0102). Owner-only: it carries her private notes.
 */
export async function GET(request: Request) {
  const user = await requireOwner(request)
  if (user instanceof Response) return user

  const param = new URL(request.url).searchParams.get('date')
  if (param !== null && !isStudioDate(param)) {
    return Response.json(
      { error: 'invalid_date', message: 'Dates must be real dates written YYYY-MM-DD.' },
      { status: 400, headers: noStore },
    )
  }

  const at = now()
  const date = param ?? briefingDate(at, (await getSettings()).timezone)
  const briefing = await buildBriefing(date, at)
  return Response.json(
    { date: briefing.date, body: briefing.body, generatedAt: briefing.generatedAt.toISOString(), source: briefing.source },
    { headers: noStore },
  )
}
