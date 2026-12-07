// Every push and in-app record line the studio sends, word for word from
// ux-design §6.1 and §6.2. One function per message, typed variables, no I/O:
// notify.ts fetches Settings and data and hands them in.
//
// Rules the tests hold this file to:
// - There are no texts (ADR 0110). A client notice is a push plus a record
//   line in their thread with Yoyo; an owner alert is a push.
// - Nothing here carries the address. Builders take the studio as
//   `StudioNames`, so none can even reach it. In the app it comes only from
//   GET /api/v1/bookings/[id]/address, inside its window.
// - Record lines never say "tap" and never carry a link: they sit in the
//   thread, not on the lock screen.

import { formatTime } from './booking'
import { formatStudioDate } from './studioTime'

export type StudioNames = { studioName: string; ownerName: string }
export type PushCopy = { title: string; body: string }

const PREVIEW_CHARS = 100

function dollars(cents: number): string {
  return cents % 100 === 0 ? `$${cents / 100}` : `$${(cents / 100).toFixed(2)}`
}

function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? name
}

/** The first 100 characters of a message (ux-design §6.2), also the inbox's last-message line. */
export function preview(text: string): string {
  const flat = text.trim()
  return flat.length <= PREVIEW_CHARS ? flat : `${flat.slice(0, PREVIEW_CHARS - 1)}…`
}

// ---- In-app record (ux-design §6.1, ADR 0110) --------------------------------

export function bookingConfirmedRecord(v: { date: string; startMinute: number; serviceName: string; priceCents: number }): string {
  return `You're booked for ${formatStudioDate(v.date)} at ${formatTime(v.startMinute)} — ${v.serviceName}, ${dollars(v.priceCents)}.`
}

export function bookingChangedRecord(v: { date: string; startMinute: number }): string {
  return `Your visit is now ${formatStudioDate(v.date)} at ${formatTime(v.startMinute)}.`
}

/** Never the address: it is in the app, behind Show address, from the same hour (ADR 0110). */
export function reminderRecord(v: { startMinute: number; serviceName: string }): string {
  return `See you tomorrow at ${formatTime(v.startMinute)} for ${v.serviceName}. The address is in the app.`
}

export function cancelledByClientRecord(v: { date: string }): string {
  return `Your visit on ${formatStudioDate(v.date)} is cancelled.`
}

export function cancelledByOwnerRecord(studio: StudioNames, v: { date: string }): string {
  return `${studio.ownerName} has had to cancel your visit on ${formatStudioDate(v.date)}.`
}

export function requestApprovedRecord(): string {
  return 'Welcome! You can book your first visit now.'
}

export function bookingPausedRecord(studio: StudioNames): string {
  return `We missed you today. Booking is paused for now — message ${studio.ownerName} to sort it out.`
}

// ---- Push (ux-design §6.2) --------------------------------------------------

export function requestCardPush(v: { requesterName: string; confirmed: number; asked: number }): PushCopy {
  return { title: 'New request', body: `${v.requesterName} — ${v.confirmed} of ${v.asked} confirmed. Tap to decide.` }
}

/**
 * ux-design §6.2, ADR 0110 (Q5): who came in through an invite, and via whom.
 * The caller passes first names that already passed personName (invites.ts),
 * or its neutral fallbacks, so they are used as given.
 */
export function newMemberPush(v: { memberName: string; inviterName: string }): PushCopy {
  return { title: 'New member', body: `${v.memberName}, via ${v.inviterName}` }
}

export function newBookingPush(v: { clientName: string; date: string; startMinute: number; serviceName: string }): PushCopy {
  return {
    title: 'New booking',
    body: `${firstName(v.clientName)} · ${formatStudioDate(v.date)}, ${formatTime(v.startMinute)} · ${v.serviceName}`,
  }
}

export function bookingMovedPush(v: { clientName: string; date: string; startMinute: number }): PushCopy {
  return {
    title: 'Booking moved',
    body: `${firstName(v.clientName)} moved to ${formatStudioDate(v.date)}, ${formatTime(v.startMinute)}`,
  }
}

export function ownerCancellationPush(v: { clientName: string; date: string }): PushCopy {
  return { title: 'Cancelled', body: `${firstName(v.clientName)} cancelled ${formatStudioDate(v.date)}. That day's open again.` }
}

export function ownerMessagePush(v: { clientName: string; text: string }): PushCopy {
  return { title: v.clientName, body: preview(v.text) }
}

/**
 * A client reported one of Yoyo's messages (ADR 0113). Fixed words: never the
 * message, only the reporter's first name, which reports.ts has already
 * passed through personName.
 */
export function messageReportedPush(v: { clientName: string }): PushCopy {
  return { title: 'Message reported', body: `${v.clientName} reported one of your messages. Tap to see it.` }
}

export type BriefingVisit = { clientName: string; startMinute: number; serviceName: string }

const noteCount = (n: number) => `${n} ${n === 1 ? 'note' : 'notes'}`

export function briefingPush(v: { visit: BriefingVisit | null; notes: number }): PushCopy {
  if (!v.visit) return { title: 'Tomorrow', body: 'No one booked tomorrow.' }
  const notes = v.notes === 0 ? '' : ` ${noteCount(v.notes)}.`
  return {
    title: 'Tomorrow',
    body: `${firstName(v.visit.clientName)} at ${formatTime(v.visit.startMinute)} — ${v.visit.serviceName}.${notes}`,
  }
}

/**
 * "Kara", or "Kara and 2 others" with `it`/`them`. ux-design §6.2 words one
 * visit; a one-chair day has one (dayHold), but the count is what was found.
 */
function unpaidWho(v: { clientName: string; count: number }): { who: string; it: string } {
  const name = firstName(v.clientName)
  if (v.count <= 1) return { who: name, it: 'it' }
  const others = v.count - 1
  return { who: `${name} and ${others} other${others === 1 ? '' : 's'}`, it: 'them' }
}

export function unpaidNudgePush(v: { clientName: string; count: number }): PushCopy {
  const { who, it } = unpaidWho(v)
  return { title: 'Payment', body: `Did ${who} pay today? Tap to mark ${it}.` }
}

/**
 * Never the address (lock screen). It points at the app, where the address
 * window opens at the same hour as this push (ADR 0110).
 */
export function reminderPush(_studio: StudioNames, v: { startMinute: number; serviceName: string }): PushCopy {
  return { title: 'See you tomorrow', body: `${formatTime(v.startMinute)} · ${v.serviceName}. The address is in the app.` }
}

export function messageFromOwnerPush(studio: StudioNames, v: { text: string }): PushCopy {
  return { title: studio.ownerName, body: preview(v.text) }
}

export function memberAskPush(v: { requesterName: string }): PushCopy {
  return { title: 'Quick question', body: `Does ${v.requesterName} know you? Tap to answer.` }
}

export function cancelledByOwnerPush(studio: StudioNames, v: { date: string }): PushCopy {
  return {
    title: 'Visit cancelled',
    body: `${studio.ownerName} has had to cancel your visit on ${formatStudioDate(v.date)}. Tap to pick another day.`,
  }
}

export function bookingConfirmedPush(v: { date: string; startMinute: number; serviceName: string }): PushCopy {
  return { title: "You're booked", body: `${formatStudioDate(v.date)}, ${formatTime(v.startMinute)} · ${v.serviceName}` }
}

export function bookingChangedPush(v: { date: string; startMinute: number }): PushCopy {
  return { title: 'Visit moved', body: `Now ${formatStudioDate(v.date)}, ${formatTime(v.startMinute)}. See you then!` }
}

export function cancelledByClientPush(v: { date: string }): PushCopy {
  return { title: 'Visit cancelled', body: `Your visit on ${formatStudioDate(v.date)} is cancelled. Book again anytime.` }
}

export function bookingPausedPush(studio: StudioNames): PushCopy {
  return { title: 'Booking paused', body: `We missed you today. Message ${studio.ownerName} to sort it out.` }
}

export function requestApprovedPush(): PushCopy {
  return { title: 'Welcome!', body: 'You can book your first visit now.' }
}

/** To someone never admitted: no thread, so no record line; the stage screen is their record (ADR 0110). */
export function requestDeclinedPush(studio: StudioNames): PushCopy {
  return {
    title: studio.studioName,
    body: `Thanks for your interest. ${studio.ownerName} isn't able to take new clients right now.`,
  }
}
