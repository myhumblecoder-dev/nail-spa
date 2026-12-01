// What a client may pick, day → time → service (ADR 0067). Pure: the routes
// load today, the settings, closed days and held days and hand them in. The
// window and fit rules themselves live in booking.ts and are composed here, so
// what the calendar offers and what canBook accepts can't drift apart.

import type { Settings } from '@prisma/client'
import { bookableDates, startTimes } from './booking'

export type DayState = 'bookable' | 'closed' | 'taken'

type Fittable = { id: string; durationMinutes: number }
type DaySettings = Pick<Settings, 'bookingWindowDays' | 'dayStartMinute' | 'dayEndMinute' | 'slotStepMinutes'>

export type DayCalendar = {
  today: string
  closedDays: ReadonlySet<string>
  heldDays: ReadonlySet<string>
  /** The active menu: a day where none of it fits has nothing to book. */
  services: readonly Fittable[]
  settings: DaySettings
}

/**
 * Every date from tomorrow to the window end (ADR 0007), narrowed to
 * `from`..`to` if given, each with its state. Closed wins over taken: Yoyo's
 * day off is the reason a client can act on, and it says nothing about anyone.
 * A day where no active service fits at any start (an empty menu, or every
 * service longer than the day) is closed too, so picking a day never leads to
 * an empty time list (ADR 0067). Never who holds a day: only `{date, state}`.
 */
export function datesFor(
  opts: DayCalendar & { from?: string; to?: string },
): { date: string; state: DayState }[] {
  const { today, from, to, closedDays, heldDays, services, settings } = opts
  // Hours are the same every day, so whether anything fits is one answer for the whole window.
  const nothingFits = startsFor(services, settings).length === 0
  // With nothing closed or held, bookableDates is exactly the window.
  const window = bookableDates({ today, windowDays: settings.bookingWindowDays, closedDays: new Set(), heldDays: new Set() })
  return window
    .filter((date) => (from === undefined || date >= from) && (to === undefined || date <= to))
    .map((date) => ({
      date,
      state: nothingFits || closedDays.has(date) ? 'closed' : heldDays.has(date) ? 'taken' : 'bookable',
    }))
}

/** The state of one date, or null if it is outside the window (today, the past, too far ahead). */
export function dayState(date: string, calendar: DayCalendar): DayState | null {
  return datesFor({ ...calendar, from: date, to: date })[0]?.state ?? null
}

/**
 * The start times of a bookable day, each with the ids of the services that
 * end by close from it, in the order given (the menu's). A time no service fits
 * is not offered. Wall-clock minutes, so a DST day is like any other.
 */
export function startsFor(
  services: readonly Fittable[],
  settings: Pick<Settings, 'dayStartMinute' | 'dayEndMinute' | 'slotStepMinutes'>,
): { minute: number; serviceIds: string[] }[] {
  const byMinute = new Map<number, string[]>()
  for (const service of services) {
    const minutes = startTimes({
      dayStartMinute: settings.dayStartMinute,
      dayEndMinute: settings.dayEndMinute,
      stepMinutes: settings.slotStepMinutes,
      durationMinutes: service.durationMinutes,
    })
    for (const minute of minutes) byMinute.set(minute, [...(byMinute.get(minute) ?? []), service.id])
  }
  return [...byMinute.entries()].sort(([a], [b]) => a - b).map(([minute, serviceIds]) => ({ minute, serviceIds }))
}
