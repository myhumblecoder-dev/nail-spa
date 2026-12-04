import type { BookingStatus } from '@prisma/client'
import { addDays } from '@/lib/booking'
import { studioDateAndMinute } from '@/lib/studioTime'

// The address window (ADR 0110, superseding 0068): a client with a confirmed
// visit may see the studio's address in the app from the evening before until
// the visit day ends. Pure: the caller passes "now" from clock.now() and the
// studio's time zone, so this file decides only the rule.

/**
 * The studio hour, the evening before a visit, when the reminder goes out and
 * the address window opens. Shared so the push saying "The address is in the
 * app" and the button that shows it arrive together.
 */
export const REMINDER_HOUR = 17

type Visit = { date: string; status: BookingStatus }

/**
 * Open from 17:00 studio time the day before `date` until 23:59 on `date`,
 * for a BOOKED visit, or a COMPLETED one on its own day (Yoyo may mark it done
 * before the client has left). Cancelled and no-show visits never qualify.
 * `at` is studio date and minute (studioTime.studioDateAndMinute).
 */
export function addressWindowOpenAt(visit: Visit, at: { today: string; minute: number }): boolean {
  if (visit.status === 'COMPLETED') return visit.date === at.today
  if (visit.status !== 'BOOKED') return false
  if (visit.date === at.today) return true
  return visit.date === addDays(at.today, 1) && at.minute >= REMINDER_HOUR * 60
}

/** `addressWindowOpenAt` for an instant, converted in the studio's zone so 17:00 is wall clock across DST. */
export function addressWindowOpen(visit: Visit, now: Date, timezone: string): boolean {
  const { date, minute } = studioDateAndMinute(now, timezone)
  return addressWindowOpenAt(visit, { today: date, minute })
}

/**
 * Whether the caller may see the address for this visit now: the yes/no behind
 * `BookingDto.canShowAddress` and `GET /bookings/[id]/address`.
 *
 * - A client: the window above, and only with an address on file.
 * - The App Review demo account (owner ruling, ADR 0110): any upcoming BOOKED
 *   visit, today or later, at any time of day, whether or not Yoyo has set an
 *   address, because a reviewer must reach the feature without waiting for
 *   17:00 the day before. It is shown DEMO_ADDRESS, never the real one.
 */
export function canShowAddress(
  visit: Visit,
  at: { today: string; minute: number },
  who: { isDemo: boolean; addressSet: boolean },
): boolean {
  if (who.isDemo) return visit.status === 'BOOKED' && visit.date >= at.today
  return who.addressSet && addressWindowOpenAt(visit, at)
}

/** Yoyo has an address on file. A blank one, or an arrival note alone, is not one. */
export function hasAddress(settings: { address: string | null }): boolean {
  return (settings.address ?? '').trim() !== ''
}

/**
 * What the App Review demo account (ADR 0023) sees instead of Yoyo's home.
 * Fixed, so a reviewer can be told what to expect.
 */
export const DEMO_ADDRESS = {
  address: '1 Sample Street, Springfield',
  addressNote: 'This is a sample address for the demo account.',
} as const
