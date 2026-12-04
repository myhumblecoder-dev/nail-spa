// Every text and push the studio sends, word for word from ux-design §6.1 and
// §6.2. One function per message, typed variables, no I/O: notify.ts fetches
// Settings and data and hands them in.
//
// Rules the tests hold this file to:
// - Every text starts with the studio name (ADR 0049), taken from Settings.
// - The address appears only in reminderText (ADR 0068). Builders take the
//   studio as `StudioNames`, so no other builder can even reach it.
// - Pushes never carry the address (lock-screen privacy).
//
// Not here: the verification code text. Twilio Verify sends its own template
// and we never see the code (ADR 0049).

import { formatTime } from './booking'
import { formatStudioDate } from './studioTime'

export type StudioNames = { studioName: string; ownerName: string }
export type StudioWithAddress = StudioNames & { address: string | null; addressNote: string | null }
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

const say = (studio: StudioNames, text: string) => `${studio.studioName}: ${text}`

// ---- SMS (ux-design §6.1) ---------------------------------------------------

/**
 * ux-design §6.1 has the invite starting with the inviter's name; ADR 0049
 * (every text starts with the studio name) wins, so the studio name leads.
 */
export function inviteText(studio: StudioNames, v: { inviterName: string; expiresOn: string; link: string }): string {
  return say(
    studio,
    `${v.inviterName} invited you to book nails with ${studio.ownerName}. Your personal link (expires ${formatStudioDate(v.expiresOn)}): ${v.link}`
  )
}

export function bookingConfirmationText(
  studio: StudioNames,
  v: { date: string; startMinute: number; serviceName: string; priceCents: number; link: string }
): string {
  return say(
    studio,
    `you're booked for ${formatStudioDate(v.date)} at ${formatTime(v.startMinute)} — ${v.serviceName}, ${dollars(v.priceCents)}. We'll text the address the day before. Change or cancel: ${v.link}`
  )
}

export function bookingChangedText(studio: StudioNames, v: { date: string; startMinute: number }): string {
  return say(studio, `your visit is now ${formatStudioDate(v.date)} at ${formatTime(v.startMinute)}. See you then!`)
}

/** The one text that carries the address (ADR 0068). */
export function reminderText(
  studio: StudioWithAddress,
  v: { startMinute: number; serviceName: string; link: string }
): string {
  const parts = [`see you tomorrow at ${formatTime(v.startMinute)} for ${v.serviceName}.`]
  if (studio.address?.trim()) parts.push(`Address: ${studio.address.trim()}.`)
  if (studio.addressNote?.trim()) parts.push(studio.addressNote.trim())
  parts.push(`Need to change? ${v.link}`)
  return say(studio, parts.join(' '))
}

export function cancelledByClientText(studio: StudioNames, v: { date: string; link: string }): string {
  return say(studio, `your visit on ${formatStudioDate(v.date)} is cancelled. Book again anytime: ${v.link}`)
}

export function cancelledByOwnerText(studio: StudioNames, v: { date: string; link: string }): string {
  return say(
    studio,
    `sorry, ${studio.ownerName} has had to cancel your visit on ${formatStudioDate(v.date)}. Pick another day here: ${v.link}`
  )
}

export function memberConfirmationAskText(studio: StudioNames, v: { requesterName: string; link: string }): string {
  return say(studio, `${v.requesterName} has asked to join and says you know each other. Is that right? ${v.link}`)
}

export function requestApprovedText(studio: StudioNames, v: { link: string }): string {
  return say(studio, `welcome! You can book your first visit here: ${v.link}`)
}

export function requestDeclinedText(studio: StudioNames): string {
  return say(studio, `thanks for your interest. ${studio.ownerName} isn't able to take new clients right now.`)
}

export function removedText(studio: StudioNames): string {
  return say(studio, 'your account has been closed and upcoming visits cancelled. Thanks for coming in.')
}

export function bookingPausedText(studio: StudioNames): string {
  return say(
    studio,
    `we missed you today. Booking is paused for now — message ${studio.ownerName} in the app to sort it out.`
  )
}

/** After a verified phone links a new Apple or Google sign-in to a member (ADR 0031, 0086). */
export function signInAddedText(studio: StudioNames): string {
  return say(studio, `a new sign-in was added to your ${studio.studioName} account. If this wasn't you, message ${studio.ownerName}.`)
}

/**
 * Yoyo replied and the client has no device to push to (ADR 0093). Not the
 * reply itself: a text is a nudge to open the thread, and it keeps message
 * bodies out of SMS (and out of the A2P campaign's sample set).
 */
export function messageReplyText(studio: StudioNames, v: { link: string }): string {
  return say(studio, `${studio.ownerName} replied to your message. ${v.link}`)
}

/**
 * Yoyo's text when she has no device for the 18:00 push (ADR 0100). Worded
 * for a text: there is nothing to tap, and it says where to mark it.
 */
export function unpaidNudgeText(studio: StudioNames, v: { clientName: string; count: number }): string {
  const { who, it } = unpaidWho(v)
  return say(studio, `did ${who} pay today? If so, mark ${it} paid in the app.`)
}

/**
 * Yoyo's evening briefing as a text, when she has no device for the push
 * (ADR 0102). Worded for a text: it says where the briefing is rather than
 * leaving "1 note." hanging, and never carries the notes or the narration.
 */
export function briefingText(studio: StudioNames, v: { visit: BriefingVisit | null; notes: number }): string {
  if (!v.visit) return say(studio, 'no one booked tomorrow.')
  const where = v.notes === 0 ? 'Your briefing is in the app.' : `Your briefing and ${noteCount(v.notes)} are in the app.`
  return say(
    studio,
    `tomorrow, ${firstName(v.visit.clientName)} at ${formatTime(v.visit.startMinute)} — ${v.visit.serviceName}. ${where}`
  )
}

/**
 * Yoyo's request-card text when she has no device for the push (architecture
 * §9, ADR 0108). Worded for a text: nothing to tap, it says where to decide.
 * Like the push, never the request's answers or the AI's notes.
 */
export function requestCardText(
  studio: StudioNames,
  v: { requesterName: string; confirmed: number; asked: number }
): string {
  return say(studio, `new request from ${v.requesterName} — ${v.confirmed} of ${v.asked} confirmed. Decide in the app.`)
}

// ---- Push (ux-design §6.2) --------------------------------------------------

export function requestCardPush(v: { requesterName: string; confirmed: number; asked: number }): PushCopy {
  return { title: 'New request', body: `${v.requesterName} — ${v.confirmed} of ${v.asked} confirmed. Tap to decide.` }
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

/** The owner's own devices hear about a sign-in added to her account (ADR 0086). */
export function ownerSignInAddedPush(studio: StudioNames): PushCopy {
  return { title: 'New sign-in', body: `A new sign-in was added to your ${studio.studioName} account.` }
}

/**
 * Never the address (lock screen). When the reminder text did not reach the
 * client (opted out, no phone, the send failed) the push cannot point at it,
 * so it sends them to the owner instead (owner decision, ADR 0100).
 */
export function reminderPush(
  studio: StudioNames,
  v: { startMinute: number; serviceName: string; textDelivered: boolean }
): PushCopy {
  const where = v.textDelivered ? 'The address is in your texts.' : `Message ${studio.ownerName} for the address.`
  return { title: 'See you tomorrow', body: `${formatTime(v.startMinute)} · ${v.serviceName}. ${where}` }
}

export function messageFromOwnerPush(studio: StudioNames, v: { text: string }): PushCopy {
  return { title: studio.ownerName, body: preview(v.text) }
}

export function memberAskPush(v: { requesterName: string }): PushCopy {
  return { title: 'Quick question', body: `Does ${v.requesterName} know you? Tap to answer.` }
}

/**
 * Not in ux-design §6.2, which has the cancellation text but no push for it;
 * §4.10 routes this push to the Visit tab, so it needs words. Mirrors the text.
 */
export function cancelledByOwnerPush(studio: StudioNames, v: { date: string }): PushCopy {
  return {
    title: 'Visit cancelled',
    body: `${studio.ownerName} has had to cancel your visit on ${formatStudioDate(v.date)}. Tap to pick another day.`,
  }
}
