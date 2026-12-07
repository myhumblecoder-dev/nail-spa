// Yoyo's calendar, her Today screen and closing days (S9.3, architecture §4).
// Owner-only: called only from routes under api/v1/owner (requireOwner). Every
// visit goes out through ownerBookingDto, never as a raw row.
//
// The demo (App Review) account's visits are left out everywhere here: they
// never hold a day and must not clutter Yoyo's book (User.isDemo, ADR 0023).

import { prisma } from '@/lib/db'
import { now } from '@/lib/clock'
import { getSettings, type Settings } from '@/lib/settings'
import { studioDateAndMinute } from '@/lib/studioTime'
import { addDays } from '@/lib/booking'
import { lockDay, type Refused } from '@/lib/bookingService'
import { countUnreadThreads } from '@/lib/messages'
import { activeServices } from '@/lib/calendar'
import { menuIssue, type MenuIssue } from '@/lib/availability'
import { OWNER_BOOKING_SELECT, ownerBookingDto, owesPayment, type OwnerBookingDto, type OwnerBookingRow } from '@/lib/dto'

/** The longest range one calendar read returns: about three months. */
export const MAX_RANGE_DAYS = 92
/** Unpaid visits on Today: plenty for a one-chair studio, and bounded. */
const UNPAID_LIMIT = 100

export type CalendarDay = {
  date: string
  closed: boolean
  closedNote?: string
  booking?: OwnerBookingDto
}

const realClient = { client: { isDemo: false } } as const
// Newest first within a day, so pickBooking sees the latest of several no-shows first.
const byDayThenLatest = [{ date: 'asc' as const }, { updatedAt: 'desc' as const }]

/**
 * The one visit a day shows: the one holding the day (BOOKED or COMPLETED) if
 * any, else the latest no-show. Cancelled visits are never read, so a day
 * whose visit was cancelled shows as free, which is what it is.
 */
function pickBooking(rows: OwnerBookingRow[]): OwnerBookingRow | undefined {
  return rows.find((r) => r.status === 'BOOKED' || r.status === 'COMPLETED') ?? rows.find((r) => r.status === 'NO_SHOW')
}

function dayEntry(date: string, closed: { note: string | null } | undefined, rows: OwnerBookingRow[]): CalendarDay {
  const booking = pickBooking(rows)
  return {
    date,
    closed: closed !== undefined,
    ...(closed?.note ? { closedNote: closed.note } : {}),
    ...(booking ? { booking: ownerBookingDto(booking) } : {}),
  }
}

export async function studioToday(): Promise<{ today: string; minute: number; windowDays: number; settings: Settings }> {
  const settings = await getSettings()
  const at = studioDateAndMinute(now(), settings.timezone)
  return { today: at.date, minute: at.minute, windowDays: settings.bookingWindowDays, settings }
}

/**
 * Why clients can't book anything right now, or null (ADR 0120): Yoyo's Today
 * and Calendar prompt her to fix the menu, since her own calendar looks open.
 */
async function currentMenuIssue(settings: Settings): Promise<MenuIssue | null> {
  return menuIssue(await activeServices(), settings)
}

/**
 * Every date from `from` to `to` inclusive, each with its closed state and
 * visit, and the menu issue that keeps clients from booking any of them.
 * Dates must be valid and ordered.
 */
export async function ownerCalendar(from: string, to: string): Promise<{ days: CalendarDay[]; menuIssue: MenuIssue | null }> {
  const range = { gte: from, lte: to }
  const [issue, closed, rows] = await Promise.all([
    getSettings().then(currentMenuIssue),
    prisma.closedDay.findMany({ where: { date: range } }),
    prisma.booking.findMany({
      where: { date: range, status: { not: 'CANCELLED' }, ...realClient },
      select: OWNER_BOOKING_SELECT,
      orderBy: byDayThenLatest,
    }),
  ])
  const closedByDate = new Map(closed.map((c) => [c.date, c]))
  const days: CalendarDay[] = []
  for (let date = from; date <= to; date = addDays(date, 1)) {
    days.push(dayEntry(date, closedByDate.get(date), rows.filter((r) => r.date === date)))
  }
  return { days, menuIssue: issue }
}

export type UnpaidItem = { bookingId: string; clientName: string; priceCents: number; date: string }

export type TodayDto = CalendarDay & {
  /** Yoyo's private notes on today's client; 0 with no visit. */
  notesCount: number
  needsYou: { requests: number; unpaid: UnpaidItem[]; unreadThreads: number }
  /** Why clients can't book any day, or null: Today's "add a service" prompt (ADR 0120). */
  menuIssue: MenuIssue | null
}

export async function ownerToday(): Promise<TodayDto> {
  const { today, minute, settings } = await studioToday()
  const [closed, todays, owed, requests, unreadThreads, issue] = await Promise.all([
    prisma.closedDay.findUnique({ where: { date: today } }),
    prisma.booking.findMany({
      where: { date: today, status: { not: 'CANCELLED' }, ...realClient },
      select: OWNER_BOOKING_SELECT,
      orderBy: byDayThenLatest,
    }),
    // Candidates only: whether a visit today has ended needs its start and
    // length, so owesPayment decides (the same rule as the client's Pay button).
    prisma.booking.findMany({
      where: { paidAt: null, status: { in: ['BOOKED', 'COMPLETED'] }, date: { lte: today }, ...realClient },
      select: OWNER_BOOKING_SELECT,
      orderBy: [{ date: 'desc' }, { startMinute: 'desc' }],
      take: UNPAID_LIMIT,
    }),
    prisma.joinRequest.count({ where: { status: 'WITH_OWNER' } }),
    countUnreadThreads(),
    currentMenuIssue(settings),
  ])

  const day = dayEntry(today, closed ?? undefined, todays)
  const notesCount = day.booking ? await prisma.clientNote.count({ where: { clientId: day.booking.clientId } }) : 0
  const unpaid = owed
    .filter((b) => owesPayment(b, { today, minute }))
    .map((b) => {
      const dto = ownerBookingDto(b)
      return { bookingId: dto.id, clientName: dto.clientName, priceCents: dto.priceCents, date: dto.date }
    })

  return {
    ...day,
    notesCount,
    needsYou: { requests, unpaid, unreadThreads },
    menuIssue: issue,
  }
}

export type ClosedDayDto = { date: string; closed: boolean; closedNote?: string }

/**
 * Closes a day. Refused while a BOOKED visit holds it: Yoyo cancels that visit
 * first, which tells the client (no silent cancellations, architecture §5.2).
 * A completed visit (today, already done) doesn't stop her closing the rest of
 * the day. Checked under the day's lock, so a booking can't slip in between.
 */
export async function closeDay(date: string, note: string | null): Promise<{ ok: true; day: ClosedDayDto } | Refused> {
  return prisma.$transaction(async (tx) => {
    await lockDay(tx, date)
    const held = await tx.booking.findFirst({ where: { dayHold: date, status: 'BOOKED' }, select: { id: true } })
    if (held) {
      return {
        ok: false as const,
        status: 409 as const,
        error: 'day_has_booking',
        message: 'Someone is booked that day. Cancel their visit first, then close the day.',
      }
    }
    const row = await tx.closedDay.upsert({ where: { date }, create: { date, note }, update: { note } })
    return { ok: true as const, day: { date: row.date, closed: true, ...(row.note ? { closedNote: row.note } : {}) } }
  })
}

/** Reopens a day; reopening an open day is the same answer. */
export async function reopenDay(date: string): Promise<ClosedDayDto> {
  await prisma.closedDay.deleteMany({ where: { date } })
  return { date, closed: false }
}
