// The only place that converts between instants and studio-local dates and
// minutes (ADR 0043). Dates are "YYYY-MM-DD" strings in the studio's IANA zone
// (Settings.timezone); times are minutes after local midnight. Intl only, no
// date library: the host's own zone never enters any calculation here.

export { addDays, formatTime } from './booking'

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/
const MINUTE_MS = 60_000

// Midnight UTC of a valid studio date, as scratch space for calendar arithmetic.
function utcMidnight(date: string): number {
  const m = DATE_RE.exec(date)
  const ms = m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : NaN
  // Date.UTC rolls 2026-02-30 over to 2 Mar; a round trip catches that.
  if (Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== date) {
    throw new Error(`Not a YYYY-MM-DD date: ${date}`)
  }
  return ms
}

/** A real "YYYY-MM-DD" calendar date, as a route checks a query or path value before using it. */
export function isStudioDate(value: string): boolean {
  try {
    utcMidnight(value)
    return true
  } catch {
    return false
  }
}

const formatters = new Map<string, Intl.DateTimeFormat>()

function wallClockFormatter(tz: string): Intl.DateTimeFormat {
  let f = formatters.get(tz)
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      // h23, not hour12:false: some engines render midnight as "24" with the latter.
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    })
    formatters.set(tz, f)
  }
  return f
}

// The studio wall clock at `instant`, read as if it were UTC.
function wallClockAsUtc(instant: number, tz: string): number {
  const parts: Record<string, number> = {}
  for (const p of wallClockFormatter(tz).formatToParts(instant)) {
    if (p.type !== 'literal') parts[p.type] = Number(p.value)
  }
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute)
}

/** The studio date and minute-of-day at `instant`. Seconds are dropped. */
export function studioDateAndMinute(instant: Date, tz: string): { date: string; minute: number } {
  const wall = wallClockAsUtc(instant.getTime(), tz)
  const date = new Date(wall).toISOString().slice(0, 10)
  return { date, minute: Math.round((wall - utcMidnight(date)) / MINUTE_MS) }
}

/** The studio's date at `now`. Not UTC's: at 03:30Z in New York it is still yesterday. */
export function todayInStudio(now: Date, tz: string): string {
  return studioDateAndMinute(now, tz).date
}

/**
 * The instant at which the studio's wall clock reads `minute` on `date`.
 *
 * A time repeated by the fall-back takes its first occurrence. A time skipped
 * by spring-forward resolves to one side of the gap (unspecified; studio hours
 * never fall there).
 */
export function studioInstant(date: string, minute: number, tz: string): Date {
  if (!Number.isInteger(minute) || minute < 0 || minute >= 24 * 60) {
    throw new Error(`Not a minute of the day: ${minute}`)
  }
  const wall = utcMidnight(date) + minute * MINUTE_MS
  // Guess with the offset at the wall time read as UTC, then correct once with
  // the offset at the guess: right whenever the two straddle a DST change.
  const firstOffset = wallClockAsUtc(wall, tz) - wall
  const guess = wall - firstOffset
  const offset = wallClockAsUtc(guess, tz) - guess
  return new Date(wall - offset)
}

const displayFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: 'UTC',
  weekday: 'short',
  day: 'numeric',
  month: 'short',
})

/** "2025-12-04" → "Thu 4 Dec". A date string has no zone, so it is formatted as-is. */
export function formatStudioDate(date: string): string {
  const parts: Record<string, string> = {}
  for (const p of displayFormatter.formatToParts(utcMidnight(date))) parts[p.type] = p.value
  return `${parts.weekday} ${parts.day} ${parts.month}`
}

/**
 * 00:00 on the 1st of the studio's current month, as an instant: where the AI
 * spend month starts (ADR 0052). In New York at 03:30Z on 1 Dec it is still
 * November, so this is 1 Nov.
 */
export function studioMonthStart(now: Date, tz: string): Date {
  return studioInstant(`${todayInStudio(now, tz).slice(0, 8)}01`, 0, tz)
}
