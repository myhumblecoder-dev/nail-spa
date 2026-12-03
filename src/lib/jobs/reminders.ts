// The day-before reminder (architecture §6.2, ADRs 0068 and 0071): from 17:00
// studio time, each client with a BOOKED visit tomorrow gets the one text that
// carries the studio's address, and a push without it. Registered in
// src/lib/jobs.ts with fromHour(17), so a late tick still sends it that
// evening and a visit booked for tomorrow after 17:00 is reminded on the next
// tick.
//
// This job never reads the address: notify() hands Settings to reminderText,
// the only builder that prints it. Nothing here logs or returns message words.

import { prisma } from '@/lib/db'
import { addDays } from '@/lib/booking'
import { getSettings } from '@/lib/settings'
import { todayInStudio } from '@/lib/studioTime'
import { notify } from '@/lib/notify'
import { emptyTally, noticeKey, owedKeys, tally, type NoticeTally } from '@/lib/notices'

/** The studio date whose visits are reminded at `now`: tomorrow, in studio time. */
export function reminderDate(now: Date, tz: string): string {
  return addDays(todayInStudio(now, tz), 1)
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
      tally(
        t,
        await notify(b.clientId, 'reminder', {
          key,
          data: { bookingId: b.id, startMinute: b.startMinute, serviceName: b.serviceName },
        }),
      )
    } catch (error) {
      t.failed += 1
      console.error('cron: reminder failed', b.id, error)
    }
  }
  return t
}
