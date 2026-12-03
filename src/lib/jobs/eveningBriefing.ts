// Yoyo's evening briefing (architecture §6.2 and §7, ux-design §6.2, ADRs
// 0010, 0053, 0102): from 19:00 studio time, tomorrow's briefing is built and
// she gets one push a day, "Tomorrow: Kara at 10:00am — Gel manicure. 1 note."
// routed to /owner/briefing/<date>, or a text in its own words when she has
// no device. Registered in src/lib/jobs.ts with fromHour(BRIEFING_HOUR).
//
// The push carries the first visit and a note count, never the notes, the
// narration or the address. Nothing here logs message words.

import { addDays } from '@/lib/booking'
import { getSettings } from '@/lib/settings'
import { todayInStudio } from '@/lib/studioTime'
import { buildBriefing } from '@/lib/briefing'
import { notifyOwner } from '@/lib/notify'
import { emptyTally, noticeKey, owedKeys, tally, type NoticeTally } from '@/lib/notices'

/** The briefing goes out from this studio hour the evening before (architecture §6.2). */
export const BRIEFING_HOUR = 19

/** The studio date the briefing at `now` is about: tomorrow, in studio time. */
export function briefingDate(now: Date, tz: string): string {
  return addDays(todayInStudio(now, tz), 1)
}

/**
 * The `eveningBriefing` job, keyed `briefing:<tomorrow>`: one send per studio
 * day. A key already settled is `skipped` before anything is built, so later
 * ticks make no model call. Two ticks at once may both build (the row is
 * upserted); notify's claim lets only one send. A failed send is retried by
 * the next tick that evening while it has attempts left (ADR 0075).
 */
export async function sendEveningBriefing(now: Date): Promise<NoticeTally> {
  const t = emptyTally()
  const { timezone } = await getSettings()
  const date = briefingDate(now, timezone)
  const key = noticeKey.briefing(date)

  if (!(await owedKeys([key])).has(key)) {
    t.skipped += 1
    return t
  }
  try {
    const briefing = await buildBriefing(date, now)
    tally(t, await notifyOwner('owner_briefing', { key, data: { date, visit: briefing.visit, notes: briefing.noteCount } }))
  } catch (error) {
    t.failed += 1
    console.error('cron: briefing failed', date, error)
  }
  return t
}
