// Studio-local date strings ("YYYY-MM-DD") and minutes after midnight throughout.
// Date objects appear only as UTC scratch space, so the host time zone and DST never shift a day.

import type { MemberStatus } from './membership'

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/

export function addDays(date: string, n: number): string {
  const m = DATE_RE.exec(date)
  if (!m) throw new Error(`Not a YYYY-MM-DD date: ${date}`)
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + n))
  return d.toISOString().slice(0, 10)
}

export function formatTime(minute: number): string {
  const h24 = Math.floor(minute / 60)
  const mm = String(minute % 60).padStart(2, '0')
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12
  return `${h12}:${mm}${h24 < 12 ? 'am' : 'pm'}`
}

export function startTimes(opts: {
  dayStartMinute: number
  dayEndMinute: number
  stepMinutes: number
  durationMinutes: number
}): number[] {
  const { dayStartMinute, dayEndMinute, stepMinutes, durationMinutes } = opts
  const times: number[] = []
  // The PRD rule is that the service must *end* by close, not merely start before it.
  for (let t = dayStartMinute; t + durationMinutes <= dayEndMinute; t += stepMinutes) times.push(t)
  return times
}

export function bookableDates(opts: {
  today: string
  windowDays: number
  closedDays: ReadonlySet<string>
  heldDays: ReadonlySet<string>
}): string[] {
  const { today, windowDays, closedDays, heldDays } = opts
  const dates: string[] = []
  for (let date = addDays(today, 1); inWindow(date, today, windowDays); date = addDays(date, 1)) {
    if (!closedDays.has(date) && !heldDays.has(date)) dates.push(date)
  }
  return dates
}

// Starts tomorrow: Yoyo plans the day the evening before, so today is never bookable.
// v1 has no minimum-notice setting and no evening cut-off (ADR 0007).
function inWindow(date: string, today: string, windowDays: number): boolean {
  // YYYY-MM-DD strings sort chronologically, so plain comparison is safe.
  return date > today && date <= addDays(today, windowDays)
}

export type BookingRefusal =
  | 'not_active'
  | 'paused'
  | 'has_upcoming'
  | 'day_unavailable'
  | 'too_long'
  | 'outside_window'

export type BookingContext = {
  today: string
  windowDays: number
  closedDays: ReadonlySet<string>
  heldDays: ReadonlySet<string>
  maxUpcoming: number
  dayStartMinute: number
  dayEndMinute: number
  stepMinutes: number
  date: string
  startMinute: number
  durationMinutes: number
  // Set when the client is moving an existing BOOKED visit rather than adding one. Pass the
  // counts and held days exactly as stored (that visit included): canBook takes the visit
  // out itself, so it frees its own day and doesn't count against maxUpcoming.
  moving?: { date: string }
}

// The server's final check on Book. Account problems come first so the client sees the
// message they can act on (message Yoyo, change the visit) rather than "pick another day".
export function canBook(
  client: { status: MemberStatus; bookingPaused: boolean; upcomingCount: number },
  ctx: BookingContext,
): { ok: true } | { ok: false; reason: BookingRefusal } {
  const refuse = (reason: BookingRefusal) => ({ ok: false as const, reason })

  if (client.status !== 'ACTIVE') return refuse('not_active')
  if (client.bookingPaused) return refuse('paused')
  const upcoming = ctx.moving ? client.upcomingCount - 1 : client.upcomingCount
  if (upcoming >= ctx.maxUpcoming) return refuse('has_upcoming')

  if (!inWindow(ctx.date, ctx.today, ctx.windowDays)) return refuse('outside_window')
  const offGrid = (ctx.startMinute - ctx.dayStartMinute) % ctx.stepMinutes !== 0
  if (offGrid || ctx.startMinute < ctx.dayStartMinute) return refuse('outside_window')

  const heldByOther = ctx.heldDays.has(ctx.date) && ctx.date !== ctx.moving?.date
  if (ctx.closedDays.has(ctx.date) || heldByOther) return refuse('day_unavailable')
  if (ctx.startMinute + ctx.durationMinutes > ctx.dayEndMinute) return refuse('too_long')
  return { ok: true }
}

export type BookingStatus = 'BOOKED' | 'COMPLETED' | 'CANCELLED' | 'NO_SHOW'

// dayHold is the unique column behind one-client-per-day. A completed visit still occupies
// its day; cancelling or a no-show frees it so the owner's records never block a rebooking.
// The demo (App Review) account never holds a day: a reviewer booking must not take a real
// client's day, and its bookings are hidden from Yoyo's calendar anyway (User.isDemo).
export function dayHoldFor(status: BookingStatus, date: string, opts: { demo: boolean }): string | null {
  if (opts.demo) return null
  return status === 'BOOKED' || status === 'COMPLETED' ? date : null
}

/**
 * What a booking write sets for its status: the status and its dayHold, always together.
 * bookingService spreads this into every create and update, so no write can set one
 * without the other (ADR 0045).
 */
export function holdState<S extends BookingStatus>(
  status: S,
  date: string,
  opts: { demo: boolean },
): { status: S; dayHold: string | null } {
  return { status, dayHold: dayHoldFor(status, date, opts) }
}

export function applyNoShow(
  client: { noShowCount: number; bookingPaused: boolean },
  limit: number,
): { noShowCount: number; bookingPaused: boolean } {
  const noShowCount = client.noShowCount + 1
  // Clearing is a separate owner action (clear-pause) that resets both the count and the
  // pause, so a cleared client gets a fresh start rather than a one-miss probation (ADR 0006).
  return { noShowCount, bookingPaused: client.bookingPaused || noShowCount >= limit }
}

/**
 * Takes back one no-show Yoyo marked by mistake: the count drops by one (never
 * below 0, so a client cleared since keeps their fresh start), and a pause
 * lifts once the count is below the limit. It never pauses anyone (ADR 0083).
 */
export function undoNoShow(
  client: { noShowCount: number; bookingPaused: boolean },
  limit: number,
): { noShowCount: number; bookingPaused: boolean } {
  const noShowCount = Math.max(0, client.noShowCount - 1)
  return { noShowCount, bookingPaused: client.bookingPaused && noShowCount >= limit }
}

/**
 * The write for an undone no-show: COMPLETED, but the day is NOT held again.
 * The no-show released it and someone may have booked it since; the visit is
 * in the past either way, so holding it protects nothing. The one COMPLETED
 * visit without a dayHold (ADR 0083 refines ADR 0045 here).
 */
export function undoneNoShowState(): { status: 'COMPLETED'; dayHold: null } {
  return { status: 'COMPLETED', dayHold: null }
}

/**
 * Yoyo's clear-pause: a fresh start, so the count goes back to 0 as well as the
 * pause (ADR 0006). `pauseClearedAt` records when, so undoing a no-show marked
 * before this clear can't take a later miss off the count (ADR 0088).
 */
export function clearPause(at: Date): { noShowCount: 0; bookingPaused: false; pauseClearedAt: Date } {
  return { noShowCount: 0, bookingPaused: false, pauseClearedAt: at }
}

/**
 * Whether a no-show is still in the client's count, so undoing it should take
 * it off (ADR 0088). A clear-pause already forgave every miss marked before it.
 * `noShowAt` is null only on misses marked before the column existed, and
 * every recorded clear is newer than those.
 */
export function missCountsSinceClear(noShowAt: Date | null, pauseClearedAt: Date | null): boolean {
  if (pauseClearedAt === null) return true
  return noShowAt !== null && noShowAt > pauseClearedAt
}

/**
 * The visits a removal cancels: booked and not yet started. One that has
 * started or passed stays for Yoyo to mark done or missed, as any other visit.
 */
export function cancelledOnRemoval(
  booking: { status: BookingStatus; date: string; startMinute: number },
  at: { today: string; minute: number },
): boolean {
  if (booking.status !== 'BOOKED') return false
  return booking.date > at.today || (booking.date === at.today && booking.startMinute > at.minute)
}

// Same-day visits are excluded for the same reason same-day booking is: Yoyo plans the
// day the evening before, so on the day itself the client messages her instead.
// Any longer cancellation cut-off is a possible later setting, not v1.
export function canClientChange(booking: { status: BookingStatus; date: string }, today: string): boolean {
  return booking.status === 'BOOKED' && booking.date > today
}

export type OwnerAction = 'cancel' | 'complete' | 'no_show' | 'paid' | 'unpaid'

export type OwnerTransition =
  | { kind: 'status'; to: Exclude<BookingStatus, 'BOOKED'> }
  | { kind: 'paid'; paid: boolean }
  /** `complete` on a NO_SHOW: write undoneNoShowState() and the counts from undoNoShow(). */
  | { kind: 'undo_no_show' }
  | { kind: 'noop' }
  | { kind: 'refused' }

/**
 * What one of Yoyo's booking actions does (PATCH owner/bookings/[id]). Only a
 * BOOKED visit gets an outcome: cancelled while it is still ahead (today
 * included), done or missed once its start time has passed. Paid once its day
 * has come: payment is in person, so there is no prepayment in v1. A settled
 * visit keeps its outcome, with one exception: `complete` on a NO_SHOW undoes
 * a mistaken no-show. Asking for the outcome a visit already has is a no-op,
 * so a double tap never counts a second no-show or sends a second notice
 * (owner rulings, ADR 0083). `at` is the studio's today and minute now.
 */
export function ownerTransition(
  booking: { status: BookingStatus; date: string; startMinute: number; paid: boolean },
  action: OwnerAction,
  at: { today: string; minute: number },
): OwnerTransition {
  const { status, date, startMinute, paid } = booking
  const dayHasCome = date <= at.today
  const started = date < at.today || (date === at.today && startMinute <= at.minute)
  switch (action) {
    case 'cancel':
    case 'complete':
    case 'no_show': {
      const to = ({ cancel: 'CANCELLED', complete: 'COMPLETED', no_show: 'NO_SHOW' } as const)[action]
      if (status === to) return { kind: 'noop' }
      // The one way back from a settled outcome: Yoyo marked a no-show by mistake.
      if (status === 'NO_SHOW' && action === 'complete') return { kind: 'undo_no_show' }
      if (status !== 'BOOKED') return { kind: 'refused' }
      const allowed = action === 'cancel' ? date >= at.today : started
      return allowed ? { kind: 'status', to } : { kind: 'refused' }
    }
    case 'paid':
      if (paid) return { kind: 'noop' }
      return (status === 'BOOKED' || status === 'COMPLETED') && dayHasCome
        ? { kind: 'paid', paid: true }
        : { kind: 'refused' }
    case 'unpaid':
      return paid ? { kind: 'paid', paid: false } : { kind: 'noop' }
  }
}
