// The one place that sends a text or a push (architecture §9). It decides the
// channels per event, builds the words from copy.ts, claims the Notice key
// (ADR 0055) and sends through the provider seams (ADR 0056).
//
// Channels per event (architecture §9, ux-design §4.10 and §6):
//
// | Event                        | To     | Text       | Push | Route                     |
// |------------------------------|--------|------------|------|---------------------------|
// | invite                       | phone  | yes        | -    | -                         |
// | booking_confirmed            | client | yes        | -    | -                         |
// | booking_changed              | client | yes        | -    | -                         |
// | reminder                     | client | yes        | yes  | /bookings/<id>            |
// | booking_cancelled_by_client  | client | yes        | -    | -                         |
// | booking_cancelled_by_owner   | client | yes        | yes  | /bookings/<id>            |
// | member_confirmation_ask      | client | yes        | yes  | /confirmations/<id>       |
// | request_approved             | client | yes        | -    | -                         |
// | request_declined             | client | yes        | -    | -                         |
// | removed                      | client | yes        | -    | -                         |
// | booking_paused               | client | yes        | -    | -                         |
// | message_from_owner           | client | if no push | yes  | /messages                 |
// | owner_request_card           | owner  | if no push | yes  | /owner/requests/<id>      |
// | owner_new_booking            | owner  | -          | yes  | /owner/calendar/<date>    |
// | owner_booking_moved          | owner  | -          | yes  | /owner/calendar/<date>    |
// | owner_booking_cancelled      | owner  | -          | yes  | /owner/calendar/<date>    |
// | owner_new_message            | owner  | -          | yes  | /owner/threads/<clientId> |
// | owner_briefing               | owner  | if no push | yes  | /owner/briefing/<date>    |
// | owner_unpaid_nudge           | owner  | if no push | yes  | /owner/today              |
// | sign_in_added                | member | yes        | -    | -                         |
// | owner_sign_in_added          | owner  | -          | yes  | /owner/today              |
//
// A text goes only to a phone that has not replied STOP (`smsOptedOutAt`); a
// push goes to every device token the user has. The App Review demo account
// is never texted, and owner alerts about it are skipped. A notice that has no
// channel left is skipped without claiming its key, so it can still go out
// later.
//
// Retries (ADR 0075): a notice is `sent` only when every channel it owes got
// through, or was settled: a text Twilio refuses with 21610 (the number
// replied STOP) is recorded as `smsOptedOutAt` and is not owed again, so it
// alone never fails the notice (lastError "opted_out", ADR 0104). Otherwise
// it is `failed` and its channel narrowed to what is still owed, so calling
// notify again with the same key sends only that. Inline
// sends (confirmation, invite, Yoyo's approve/decline text) are attempted once
// and a failure stays visible in the ledger; scheduled jobs retry by
// re-running their due job. The member ask and the cron's decline text are
// also re-sent by the tick while still owed (jobs.ts, ADR 0098).

import { prisma } from '@/lib/db'
import { now } from '@/lib/clock'
import { getSettings } from '@/lib/settings'
import { claim, markFailed, markSent, type NoticeChannel } from '@/lib/notices'
import { getProviders, type PushMessage } from '@/lib/providers'
import { appRoute, isAppRoute, link, webPath } from '@/lib/links'
import * as copy from '@/lib/copy'
import { normalizePhone } from '@/lib/membership'
import type { BriefingVisit, PushCopy, StudioWithAddress } from '@/lib/copy'

export type EventData = {
  invite: { inviterName: string; expiresOn: string; code: string }
  booking_confirmed: { bookingId: string; date: string; startMinute: number; serviceName: string; priceCents: number }
  booking_changed: { date: string; startMinute: number }
  reminder: { bookingId: string; startMinute: number; serviceName: string }
  booking_cancelled_by_client: { date: string }
  booking_cancelled_by_owner: { bookingId: string; date: string }
  member_confirmation_ask: { confirmationId: string; requesterName: string }
  request_approved: Record<string, never>
  request_declined: Record<string, never>
  removed: Record<string, never>
  booking_paused: Record<string, never>
  message_from_owner: { text: string }
  owner_request_card: { requestId: string; requesterName: string; confirmed: number; asked: number }
  owner_new_booking: { clientId: string; clientName: string; date: string; startMinute: number; serviceName: string }
  owner_booking_moved: { clientId: string; clientName: string; date: string; startMinute: number }
  owner_booking_cancelled: { clientId: string; clientName: string; date: string }
  owner_new_message: { clientId: string; clientName: string; text: string }
  owner_briefing: { date: string; visit: BriefingVisit | null; notes: number }
  owner_unpaid_nudge: { clientId: string; clientName: string; count: number }
  sign_in_added: Record<string, never>
  owner_sign_in_added: Record<string, never>
}

export type NotifyEvent = keyof EventData

/** What the push's words may depend on: whether the client has this notice's text. */
export type PushContext = { textDelivered: boolean }

type EventSpec<D> = {
  /** true: always (unless opted out). 'fallback': only when there is no device to push to. */
  sms: boolean | 'fallback'
  push: boolean
  text?: (studio: StudioWithAddress, data: D) => string
  /** Built after the text attempt, so it can say whether the text arrived (the reminder's "address is in your texts"). */
  pushCopy?: (studio: StudioWithAddress, data: D, ctx: PushContext) => PushCopy
  route?: (data: D) => string
  /** The client an owner alert is about, for the demo-account skip. */
  aboutClient?: (data: D) => string
}

const ownerPush = <D>(
  pushCopy: (studio: StudioWithAddress, data: D) => PushCopy,
  route: (data: D) => string,
  opts: {
    /** Text Yoyo when she has no device: `true` reuses the push's words; a builder gives the text its own. */
    smsFallback?: boolean | ((studio: StudioWithAddress, data: D) => string)
    aboutClient?: (data: D) => string
  } = {}
): EventSpec<D> => ({
  sms: opts.smsFallback ? 'fallback' : false,
  push: true,
  pushCopy,
  route,
  aboutClient: opts.aboutClient,
  text:
    typeof opts.smsFallback === 'function'
      ? opts.smsFallback
      : opts.smsFallback
        ? (studio, data) => copy.ownerFallbackText(studio, pushCopy(studio, data))
        : undefined,
})

const textOnly = <D>(text: (studio: StudioWithAddress, data: D) => string): EventSpec<D> => ({
  sms: true,
  push: false,
  text,
})

export const EVENTS: { [E in NotifyEvent]: EventSpec<EventData[E]> } = {
  invite: textOnly((s, d) =>
    copy.inviteText(s, { inviterName: d.inviterName, expiresOn: d.expiresOn, link: link(webPath.invite(d.code)) })
  ),
  booking_confirmed: textOnly((s, d) =>
    copy.bookingConfirmationText(s, { ...d, link: link(webPath.booking(d.bookingId)) })
  ),
  booking_changed: textOnly((s, d) => copy.bookingChangedText(s, d)),
  reminder: {
    sms: true,
    push: true,
    // The only builder handed the address (ADR 0068).
    text: (s, d) => copy.reminderText(s, { ...d, link: link(webPath.booking(d.bookingId)) }),
    pushCopy: (s, d, ctx) => copy.reminderPush(s, { ...d, textDelivered: ctx.textDelivered }),
    route: (d) => appRoute.booking(d.bookingId),
  },
  booking_cancelled_by_client: textOnly((s, d) => copy.cancelledByClientText(s, { date: d.date, link: link(webPath.book) })),
  booking_cancelled_by_owner: {
    sms: true,
    push: true,
    text: (s, d) => copy.cancelledByOwnerText(s, { date: d.date, link: link(webPath.book) }),
    pushCopy: (s, d) => copy.cancelledByOwnerPush(s, d),
    route: (d) => appRoute.booking(d.bookingId),
  },
  member_confirmation_ask: {
    sms: true,
    push: true,
    text: (s, d) =>
      copy.memberConfirmationAskText(s, {
        requesterName: d.requesterName,
        link: link(webPath.memberConfirmation(d.confirmationId)),
      }),
    pushCopy: (_s, d) => copy.memberAskPush(d),
    route: (d) => appRoute.confirmation(d.confirmationId),
  },
  request_approved: textOnly((s) => copy.requestApprovedText(s, { link: link(webPath.book) })),
  request_declined: textOnly((s) => copy.requestDeclinedText(s)),
  removed: textOnly((s) => copy.removedText(s)),
  booking_paused: textOnly((s) => copy.bookingPausedText(s)),
  message_from_owner: {
    // A client with no device registered would otherwise never hear back
    // (ADR 0093).
    sms: 'fallback',
    push: true,
    text: (s) => copy.messageReplyText(s, { link: link(webPath.messages) }),
    pushCopy: (s, d) => copy.messageFromOwnerPush(s, d),
    route: () => appRoute.messages,
  },
  owner_request_card: ownerPush(
    (_s, d) => copy.requestCardPush(d),
    (d) => appRoute.ownerRequest(d.requestId),
    { smsFallback: true }
  ),
  owner_new_booking: ownerPush(
    (_s, d) => copy.newBookingPush(d),
    (d) => appRoute.ownerCalendar(d.date),
    { aboutClient: (d) => d.clientId }
  ),
  owner_booking_moved: ownerPush(
    (_s, d) => copy.bookingMovedPush(d),
    (d) => appRoute.ownerCalendar(d.date),
    { aboutClient: (d) => d.clientId }
  ),
  owner_booking_cancelled: ownerPush(
    (_s, d) => copy.ownerCancellationPush(d),
    (d) => appRoute.ownerCalendar(d.date),
    { aboutClient: (d) => d.clientId }
  ),
  owner_new_message: ownerPush(
    (_s, d) => copy.ownerMessagePush(d),
    (d) => appRoute.ownerThread(d.clientId),
    { aboutClient: (d) => d.clientId }
  ),
  owner_briefing: ownerPush(
    (_s, d) => copy.briefingPush(d),
    (d) => appRoute.ownerBriefing(d.date),
    // A text has nothing to open: its own words say the briefing is in the
    // app, rather than the push's bare "1 note." (ADR 0102).
    { smsFallback: (s, d) => copy.briefingText(s, d) }
  ),
  owner_unpaid_nudge: ownerPush(
    (_s, d) => copy.unpaidNudgePush(d),
    () => appRoute.ownerToday,
    // Without a device Yoyo would never hear about it; the push's "Tap to
    // mark it" makes no sense in a text, so it has its own words (ADR 0100).
    { smsFallback: (s, d) => copy.unpaidNudgeText(s, d), aboutClient: (d) => d.clientId }
  ),
  sign_in_added: textOnly((s) => copy.signInAddedText(s)),
  owner_sign_in_added: ownerPush(
    (s) => copy.ownerSignInAddedPush(s),
    () => appRoute.ownerToday
  ),
}

export type Channel = 'sms' | 'push'
export type SkipReason = 'duplicate' | 'no_channel' | 'no_recipient' | 'demo'
export type NotifyResult =
  | { status: 'sent'; channels: Channel[] }
  /** `delivered`: channels that got through; the Notice now owes only the rest. */
  | { status: 'failed'; channels: Channel[]; delivered: Channel[]; error: string }
  | { status: 'skipped'; reason: SkipReason }

/** A user id, or a phone that may not belong to anyone yet (an invite). */
export type Recipient = string | { phone: string }

const recipientSelect = {
  id: true,
  phone: true,
  smsOptedOutAt: true,
  isDemo: true,
  deviceTokens: { select: { token: true, apnsEnv: true } },
} as const

type Target = {
  userId: string | null
  phone: string | null
  smsOptedOutAt: Date | null
  isDemo: boolean
  devices: { token: string; apnsEnv: string }[]
}

async function resolve(to: Recipient): Promise<Target | null> {
  if (typeof to === 'string') {
    const user = await prisma.user.findUnique({ where: { id: to }, select: recipientSelect })
    return (
      user && {
        userId: user.id,
        phone: user.phone,
        smsOptedOutAt: user.smsOptedOutAt,
        isDemo: user.isDemo,
        devices: user.deviceTokens,
      }
    )
  }
  // Stored phones are E.164; compare and text in that form only.
  const phone = normalizePhone(to.phone)
  if (!phone) return null
  // A member's opt-out (and the demo account's no-text rule) still holds when
  // they are texted by number.
  const user = await prisma.user.findUnique({ where: { phone }, select: recipientSelect })
  return {
    userId: user?.id ?? null,
    phone,
    smsOptedOutAt: user?.smsOptedOutAt ?? null,
    isDemo: user?.isDemo ?? false,
    devices: user?.deviceTokens ?? [],
  }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Sends `event` to `to` at most once per channel per `key`. Keys name the
 * event, not the attempt (`noticeKey` in notices.ts): calling again with a key
 * that failed earlier sends only the channels it still owes.
 */
export async function notify<E extends NotifyEvent>(
  to: Recipient,
  event: E,
  opts: { key: string; data: EventData[E] }
): Promise<NotifyResult> {
  const spec = EVENTS[event] as EventSpec<EventData[E]>
  const { key, data } = opts

  const aboutId = spec.aboutClient?.(data)
  if (aboutId) {
    const about = await prisma.user.findUnique({ where: { id: aboutId }, select: { isDemo: true } })
    if (about?.isDemo) return { status: 'skipped', reason: 'demo' }
  }

  const target = await resolve(to)
  if (!target) return { status: 'skipped', reason: 'no_recipient' }

  // The App Review account's number is never texted; its pushes are fine.
  const canText = target.phone !== null && target.smsOptedOutAt === null && !target.isDemo
  const push = spec.push && target.devices.length > 0
  const text = canText && (spec.sms === true || (spec.sms === 'fallback' && !push))
  const channels: Channel[] = [...(text ? (['sms'] as const) : []), ...(push ? (['push'] as const) : [])]
  if (channels.length === 0) return { status: 'skipped', reason: target.isDemo ? 'demo' : 'no_channel' }

  // Words and route are built before the claim, so a bug here throws without
  // stranding a claimed key that would block the real send.
  const studio = await getSettings()
  const body = text ? spec.text!(studio, data) : null
  // Both wordings of the push are built (and checked) now; which one goes is
  // decided after the text attempt below.
  const pushFor = (ctx: PushContext): PushMessage => ({ ...spec.pushCopy!(studio, data, ctx), route: spec.route!(data) })
  const pushMessages = push ? { withText: pushFor({ textDelivered: true }), withoutText: pushFor({ textDelivered: false }) } : null
  for (const m of pushMessages ? [pushMessages.withText, pushMessages.withoutText] : []) {
    if (!isAppRoute(m.route)) throw new Error(`${event}: push route ${m.route} is not in the route table`)
  }

  const notice = await claim(key, channels.join('+') as NoticeChannel)
  if (!notice) return { status: 'skipped', reason: 'duplicate' }

  // A fresh claim owes every channel above. A re-claimed failed row owes only
  // the channels that did not get through last time (ADR 0075), so a retry
  // never repeats the one that worked.
  // The text always goes first, so the push can be worded knowing whether it arrived.
  const owed = (notice.channel.split('+') as Channel[]).sort((a, b) => (a === b ? 0 : a === 'sms' ? -1 : 1))
  const errors: string[] = []
  const delivered: Channel[] = []
  const undelivered: Channel[] = []
  // Settled without delivery: the text to a number that has just replied STOP.
  let optedOut = false

  for (const channel of owed) {
    if (!channels.includes(channel)) {
      // Owed, but no longer possible (opted out, device gone): never send a
      // different channel instead.
      errors.push(`${channel}: no longer reachable`)
      undelivered.push(channel)
      continue
    }
    if (channel === 'sms') {
      const outcome = await sendSms(target, body!, key, errors)
      if (outcome === 'opted_out') optedOut = true
      else (outcome === 'delivered' ? delivered : undelivered).push(channel)
      continue
    }
    // The client has this notice's text if it went out just now, or on an
    // earlier attempt: a re-claimed row that no longer owes the text, for a
    // number that can still be texted. (One that opted out since is not
    // assumed to have it.)
    const textDelivered = delivered.includes('sms') || (notice.attempts > 0 && canText && !owed.includes('sms'))
    const message = textDelivered ? pushMessages!.withText : pushMessages!.withoutText
    const ok = await sendPushes(target, message, errors)
    ;(ok ? delivered : undelivered).push(channel)
  }

  if (undelivered.length === 0) {
    await markSent(notice.id, optedOut ? 'opted_out' : undefined)
    return { status: 'sent', channels: delivered }
  }
  const error = errors.join('; ')
  await markFailed(notice.id, error, undelivered.join('+') as NoticeChannel)
  return { status: 'failed', channels: owed, delivered, error }
}

/**
 * `opted_out`: Twilio said the number replied STOP (21610). Recorded on the
 * user so later texts are skipped; the text is settled, not owed, because a
 * retry could never deliver it (ADR 0104).
 */
async function sendSms(
  target: Target,
  body: string,
  key: string,
  errors: string[]
): Promise<'delivered' | 'failed' | 'opted_out'> {
  try {
    const result = await getProviders().sms.sendText(target.phone!, body, key)
    if (result.optedOut) {
      if (target.userId) {
        await prisma.user.update({ where: { id: target.userId }, data: { smsOptedOutAt: now() } })
      }
      errors.push('sms: opted_out')
      return 'opted_out'
    }
    if (result.ok) return 'delivered'
    errors.push(`sms: ${result.error ?? 'failed'}`)
  } catch (error) {
    errors.push(`sms: ${errorText(error)}`)
  }
  return 'failed'
}

/** Delivered when any of the user's devices took it. */
async function sendPushes(target: Target, message: PushMessage, errors: string[]): Promise<boolean> {
  const failures: string[] = []
  let ok = false
  for (const device of target.devices) {
    try {
      const result = await getProviders().push.sendPush(device, message)
      if (result.ok) ok = true
      else failures.push(`push: ${result.error ?? 'failed'}`)
      if (result.unregistered) await prisma.deviceToken.deleteMany({ where: { token: device.token } })
    } catch (error) {
      failures.push(`push: ${errorText(error)}`)
    }
  }
  if (!ok) errors.push(...failures)
  return ok
}

/** notify() to the studio owner. Skipped while no owner exists yet. */
export async function notifyOwner<E extends NotifyEvent>(
  event: E,
  opts: { key: string; data: EventData[E] }
): Promise<NotifyResult> {
  const owner = await prisma.user.findFirst({ where: { role: 'OWNER' }, select: { id: true } })
  if (!owner) return { status: 'skipped', reason: 'no_recipient' }
  return notify(owner.id, event, opts)
}
