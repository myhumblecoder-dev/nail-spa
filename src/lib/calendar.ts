import { prisma } from '@/lib/db'
import { now } from '@/lib/clock'
import { getSettings, type Settings } from '@/lib/settings'
import { todayInStudio } from '@/lib/studioTime'
import { addDays } from '@/lib/booking'
import type { DayCalendar } from '@/lib/availability'
import { SERVICE_SELECT, type ServiceDto } from '@/lib/dto'

/** The active menu in Yoyo's order: what `/services` lists and what a start time is fitted against. */
export function activeServices(): Promise<ServiceDto[]> {
  return prisma.service.findMany({
    where: { active: true },
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    select: SERVICE_SELECT,
  })
}

/**
 * What the availability routes hand to availability.ts: the studio's today,
 * the settings, the active menu, and the closed and held days in the window.
 *
 * Held days come from `dayHold` alone, so a demo booking (never holds) and a
 * cancelled or no-show one (released) don't take a day, and only the date is
 * read: nobody's id leaves the query. `excludeBookingId` frees a day only when
 * the booking is the caller's own, so moving a visit can offer its own day; any
 * other id changes nothing, which also says nothing about whether it exists.
 */
export async function loadCalendar(opts: {
  callerId: string
  excludeBookingId?: string | null
}): Promise<DayCalendar & { settings: Settings; services: ServiceDto[] }> {
  const settings = await getSettings()
  const today = todayInStudio(now(), settings.timezone)
  const inWindow = { gt: today, lte: addDays(today, settings.bookingWindowDays) }

  const [services, closed, held] = await Promise.all([
    activeServices(),
    prisma.closedDay.findMany({ where: { date: inWindow }, select: { date: true } }),
    prisma.booking.findMany({
      where: {
        dayHold: inWindow,
        ...(opts.excludeBookingId ? { NOT: { id: opts.excludeBookingId, clientId: opts.callerId } } : {}),
      },
      select: { dayHold: true },
    }),
  ])

  return {
    today,
    settings,
    services,
    closedDays: new Set(closed.map((c) => c.date)),
    heldDays: new Set(held.flatMap((b) => (b.dayHold ? [b.dayHold] : []))),
  }
}
