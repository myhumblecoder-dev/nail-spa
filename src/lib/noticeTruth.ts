// Whether an inline notice the tick is about to resend is still true now
// (ADR 0117). A stored push says what was true when it was built: "You're
// booked Thursday" after a move to Friday, or a reminder after a
// cancellation, would put a wrong notice on the phone, and the newest one
// would win. So the sweep resends a row only when its event still stands
// against current data; otherwise it gives the row up quietly.
//
// Only keys on the tick's allowlist (TICK_RESENT_EVENTS in notices.ts) come
// here. Jobs that own their keys re-check before they send and are never
// resent by the tick.

import type { BookingStatus } from '@prisma/client'
import { prisma } from '@/lib/db'
import { getSettings } from '@/lib/settings'
import { studioInstant } from '@/lib/studioTime'
import { parseKey } from '@/lib/notices'

export type BookingFacts = {
  status: BookingStatus
  changeCount: number
  /** The visit's start, from its studio date and minute. */
  visitStart: Date
  /** The client's booking is paused (a no-show, ADR 0110). */
  clientPaused: boolean
}

const BOOKING_EVENTS = [
  'booking-confirm',
  'owner-new-booking',
  'booking-change',
  'owner-booking-moved',
  'booking-cancel',
  'owner-booking-cancelled',
  'booking-paused',
] as const
export type BookingEvent = (typeof BOOKING_EVENTS)[number]

/**
 * Pure: why a booking notice is no longer true at `now`, or null while it is.
 * `n`: the change number in a change key (`booking-change:<id>:<n>`).
 * - A confirmation holds while the booking is BOOKED and unchanged: after a
 *   change, its day or time may be wrong, and the change notice says it.
 * - A change holds while the booking is BOOKED and this is its latest change.
 * - A cancellation holds while the booking is CANCELLED.
 * - Each of those only before the visit starts.
 * - The paused notice is about a past visit by nature: it holds while the
 *   no-show stands and the client is still paused.
 */
export function bookingNoticeStale(
  event: BookingEvent,
  n: number | null,
  facts: BookingFacts | null,
  now: Date
): string | null {
  if (!facts) return 'stale: booking gone'
  switch (event) {
    case 'booking-paused':
      return facts.status === 'NO_SHOW' && facts.clientPaused ? null : 'stale: client no longer paused'
    case 'booking-confirm':
    case 'owner-new-booking':
      if (facts.status !== 'BOOKED') return 'stale: booking no longer booked'
      if (facts.changeCount !== 0) return 'stale: booking changed since'
      break
    case 'booking-change':
    case 'owner-booking-moved':
      if (facts.status !== 'BOOKED') return 'stale: booking no longer booked'
      if (facts.changeCount !== n) return 'stale: booking changed again since'
      break
    case 'booking-cancel':
    case 'owner-booking-cancelled':
      if (facts.status !== 'CANCELLED') return 'stale: booking not cancelled'
      break
  }
  return now.getTime() >= facts.visitStart.getTime() ? 'stale: visit has passed' : null
}

const isBookingEvent = (event: string): event is BookingEvent => (BOOKING_EVENTS as readonly string[]).includes(event)

async function bookingFacts(bookingId: string): Promise<BookingFacts | null> {
  const booking = await prisma.booking.findUnique({
    where: { id: bookingId },
    select: { status: true, changeCount: true, date: true, startMinute: true, client: { select: { bookingPaused: true } } },
  })
  if (!booking) return null
  const { timezone } = await getSettings()
  return {
    status: booking.status,
    changeCount: booking.changeCount,
    visitStart: studioInstant(booking.date, booking.startMinute, timezone),
    clientPaused: booking.client.bookingPaused,
  }
}

/**
 * Why the notice keyed `key` is no longer owed at `now`, or null while it is.
 * Reasons are fixed strings, safe for `lastError` and the log.
 */
export async function staleReason(key: string, now: Date): Promise<string | null> {
  const { event, ids } = parseKey(key)
  const [id, second] = ids

  if (isBookingEvent(event)) {
    const n = second === undefined ? null : Number(second)
    return bookingNoticeStale(event, n, await bookingFacts(id), now)
  }

  switch (event) {
    case 'request-approved': {
      const r = await prisma.joinRequest.findUnique({ where: { id }, select: { status: true, requester: { select: { status: true } } } })
      return r?.status === 'APPROVED' && r.requester.status === 'ACTIVE' ? null : 'stale: request no longer approved'
    }
    // Yoyo's decline (the cron's is its job's, sent with tickRetry: false):
    // "not taking new clients" is only true for someone still outside.
    case 'request-declined': {
      const r = await prisma.joinRequest.findUnique({ where: { id }, select: { status: true, requester: { select: { status: true } } } })
      return r?.status === 'DECLINED' && r.requester.status === 'PENDING' ? null : 'stale: request no longer declined'
    }
    case 'owner-new-member': {
      const invite = await prisma.invite.findUnique({ where: { id }, select: { usedBy: { select: { status: true } } } })
      return invite?.usedBy?.status === 'ACTIVE' ? null : 'stale: member no longer active'
    }
    // Either side's message: an account deletion wipes the thread, and with it
    // what the push points at.
    case 'message': {
      const message = await prisma.message.findUnique({ where: { id }, select: { id: true } })
      return message ? null : 'stale: message gone'
    }
    // The developer's only trace once a deletion takes the report with it
    // (ADR 0114): always still owed.
    case 'report-email':
      return null
    default:
      return 'stale: not resent by the tick'
  }
}
