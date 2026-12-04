// The day-before reminder (architecture §6.2, ADRs 0071, 0100 and 0110): from
// 17:00 studio time, each client with a BOOKED visit tomorrow gets a text and a
// push saying the address is in the app, where the address window opens at the
// same hour (src/lib/addressWindow.ts). The reminder text still carries the
// address until SMS is removed (ADR 0110); the push never does. Registered in
// src/lib/jobs.ts with fromHour(17), so a late tick still sends it that
// evening and a visit booked for tomorrow after 17:00 is reminded on the next
// tick. A visit booked or moved onto tomorrow after 17:00 is also reminded
// inline by the booking service (reminderDueNow), since the evening's last
// tick may already have run.
//
// This job never reads the address: notify() hands Settings to reminderText,
// the only message builder that prints it. Nothing here logs or returns
// message words.

import { prisma } from '@/lib/db'
import { addDays } from '@/lib/booking'
import { getSettings } from '@/lib/settings'
import { todayInStudio } from '@/lib/studioTime'
import { notify } from '@/lib/notify'
import { emptyTally, noticeKey, owedKeys, tally, type NoticeTally } from '@/lib/notices'
import { REMINDER_HOUR } from '@/lib/addressWindow'

// Re-exported for the job table (src/lib/jobs.ts). Defined beside the address
// window, which opens at the same hour (ADR 0110).
export { REMINDER_HOUR }

/** The studio date whose visits are reminded at `now`: tomorrow, in studio time. */
export function reminderDate(now: Date, tz: string): string {
  return addDays(todayInStudio(now, tz), 1)
}

/**
 * Whether a visit on `date`, booked or moved at studio time `at`, must be
 * reminded right away: it is tomorrow and the reminder hour has passed. The
 * tick cannot be relied on then: its last run of the evening may be over, and
 * from 17:00 the next day it asks about the day after (ADR 0100).
 */
export function reminderDueNow(date: string, at: { today: string; minute: number }): boolean {
  return date === addDays(at.today, 1) && at.minute >= REMINDER_HOUR * 60
}

export type RemindedVisit = { id: string; clientId: string; date: string; startMinute: number; serviceName: string }

/** The one reminder send, from the tick or inline after a late booking: one key, so either reports the other `skipped`. */
export function sendReminder(b: RemindedVisit) {
  return notify(b.clientId, 'reminder', {
    key: noticeKey.reminder(b.id, b.date),
    data: { bookingId: b.id, startMinute: b.startMinute, serviceName: b.serviceName },
  })
}

/**
 * The `reminders` job. Keyed `reminder:<bookingId>:<date>` (ADR 0071): a
 * visit moved after its reminder went out is reminded again for its new date,
 * and a second tick for the same date is `skipped`. A failed reminder is
 * retried by the next tick that evening while it has attempts left (ADR 0075).
 */
export async function sendReminders(now: Date): Promise<NoticeTally> {
  const t = emptyTally()
  const { timezone } = await getSettings()
  const date = reminderDate(now, timezone)

  // One client per day (dayHold) makes this one row in practice. Cancelled,
  // completed and no-show visits, removed or deleted clients and the App
  // Review account are never reminded.
  const bookings = await prisma.booking.findMany({
    where: { date, status: 'BOOKED', client: { isDemo: false, status: 'ACTIVE' } },
    select: { id: true, clientId: true, date: true, startMinute: true, serviceName: true },
    orderBy: [{ startMinute: 'asc' }, { id: 'asc' }],
  })
  if (bookings.length === 0) return t

  const owed = await owedKeys(bookings.map((b) => noticeKey.reminder(b.id, b.date)))
  for (const b of bookings) {
    const key = noticeKey.reminder(b.id, b.date)
    if (!owed.has(key)) {
      t.skipped += 1
      continue
    }
    try {
      tally(t, await sendReminder(b))
    } catch (error) {
      t.failed += 1
      console.error('cron: reminder failed', b.id, error)
    }
  }
  return t
}
