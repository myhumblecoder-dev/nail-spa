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
// | message_from_owner           | client | -          | yes  | /messages                 |
// | owner_request_card           | owner  | if no push | yes  | /owner/requests/<id>      |
// | owner_new_booking            | owner  | -          | yes  | /owner/calendar/<date>    |
// | owner_booking_moved          | owner  | -          | yes  | /owner/calendar/<date>    |
// | owner_booking_cancelled      | owner  | -          | yes  | /owner/calendar/<date>    |
// | owner_new_message            | owner  | -          | yes  | /owner/threads/<clientId> |
// | owner_briefing               | owner  | if no push | yes  | /owner/briefing/<date>    |
// | owner_unpaid_nudge           | owner  | -          | yes  | /owner/today              |
//
// A text goes only to a phone that has not replied STOP (`smsOptedOutAt`); a
// push goes to every device token the user has. Owner alerts about the App
// Review demo account are skipped. A notice that has no channel left is
// skipped without claiming its key, so it can still go out later.

import { prisma } from '@/lib/db'
import { now } from '@/lib/clock'
import { getSettings } from '@/lib/settings'
import { claim, markFailed, markSent, type NoticeChannel } from '@/lib/notices'
import { getProviders } from '@/lib/providers'
import { appRoute, isAppRoute, link, webPath } from '@/lib/links'
import * as copy from '@/lib/copy'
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
  owner_unpaid_nudge: { clientId: string; clientName: string }
}

export type NotifyEvent = keyof EventData

type EventSpec<D> = {
  /** true: always (unless opted out). 'fallback': only when there is no device to push to. */
  sms: boolean | 'fallback'
  push: boolean
  text?: (studio: StudioWithAddress, data: D) => string
  pushCopy?: (studio: StudioWithAddress, data: D) => PushCopy
  route?: (data: D) => string
  /** The client an owner alert is about, for the demo-account skip. */
  aboutClient?: (data: D) => string
}

const ownerPush = <D>(
  pushCopy: (studio: StudioWithAddress, data: D) => PushCopy,
  route: (data: D) => string,
  opts: { smsFallback?: boolean; aboutClient?: (data: D) => string } = {}
): EventSpec<D> => ({
  sms: opts.smsFallback ? 'fallback' : false,
  push: true,
  pushCopy,
  route,
  aboutClient: opts.aboutClient,
  text: opts.smsFallback ? (studio, data) => copy.ownerFallbackText(studio, pushCopy(studio, data)) : undefined,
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
    pushCopy: (_s, d) => copy.reminderPush(d),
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
    sms: false,
    push: true,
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
    { smsFallback: true }
  ),
  owner_unpaid_nudge: ownerPush(
    (_s, d) => copy.unpaidNudgePush(d),
    () => appRoute.ownerToday,
    { aboutClient: (d) => d.clientId }
  ),
}

export type Channel = 'sms' | 'push'
export type SkipReason = 'duplicate' | 'no_channel' | 'no_recipient' | 'demo'
export type NotifyResult =
  | { status: 'sent'; channels: Channel[]; error?: string }
  | { status: 'failed'; channels: Channel[]; error: string }
  | { status: 'skipped'; reason: SkipReason }

/** A user id, or a phone that may not belong to anyone yet (an invite). */
export type Recipient = string | { phone: string }

const recipientSelect = {
  id: true,
  phone: true,
  smsOptedOutAt: true,
  deviceTokens: { select: { token: true, apnsEnv: true } },
} as const

type Target = {
  userId: string | null
  phone: string | null
  smsOptedOutAt: Date | null
  devices: { token: string; apnsEnv: string }[]
}

async function resolve(to: Recipient): Promise<Target | null> {
  if (typeof to === 'string') {
    const user = await prisma.user.findUnique({ where: { id: to }, select: recipientSelect })
    return user && { userId: user.id, phone: user.phone, smsOptedOutAt: user.smsOptedOutAt, devices: user.deviceTokens }
  }
  // A member's opt-out still holds when they are texted by number.
  const user = await prisma.user.findUnique({ where: { phone: to.phone }, select: recipientSelect })
  return {
    userId: user?.id ?? null,
    phone: to.phone,
    smsOptedOutAt: user?.smsOptedOutAt ?? null,
    devices: user?.deviceTokens ?? [],
  }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Sends `event` to `to` at most once per `key`. Keys name the event, not the
 * attempt (`noticeKey` in notices.ts): calling again with a key that failed
 * earlier is the retry.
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

  const canText = target.phone !== null && target.smsOptedOutAt === null
  const push = spec.push && target.devices.length > 0
  const text = canText && (spec.sms === true || (spec.sms === 'fallback' && !push))
  const channels: Channel[] = [...(text ? (['sms'] as const) : []), ...(push ? (['push'] as const) : [])]
  if (channels.length === 0) return { status: 'skipped', reason: 'no_channel' }

  // Words and route are built before the claim, so a bug here throws without
  // stranding a claimed key that would block the real send.
  const studio = await getSettings()
  const body = text ? spec.text!(studio, data) : null
  const pushMessage = push ? { ...spec.pushCopy!(studio, data), route: spec.route!(data) } : null
  if (pushMessage && !isAppRoute(pushMessage.route)) {
    throw new Error(`${event}: push route ${pushMessage.route} is not in the route table`)
  }

  const notice = await claim(key, channels.join('+') as NoticeChannel)
  if (!notice) return { status: 'skipped', reason: 'duplicate' }

  const providers = getProviders()
  const errors: string[] = []
  let delivered = false

  if (body !== null) {
    try {
      const result = await providers.sms.sendText(target.phone!, body, key)
      if (result.ok) delivered = true
      else errors.push(`sms: ${result.error ?? 'failed'}`)
      if (result.optedOut && target.userId) {
        await prisma.user.update({ where: { id: target.userId }, data: { smsOptedOutAt: now() } })
      }
    } catch (error) {
      errors.push(`sms: ${errorText(error)}`)
    }
  }

  if (pushMessage) {
    for (const device of target.devices) {
      try {
        const result = await providers.push.sendPush(device, pushMessage)
        if (result.ok) delivered = true
        else errors.push(`push: ${result.error ?? 'failed'}`)
        if (result.unregistered) await prisma.deviceToken.deleteMany({ where: { token: device.token } })
      } catch (error) {
        errors.push(`push: ${errorText(error)}`)
      }
    }
  }

  const error = errors.join('; ')
  if (delivered) {
    // One channel got through: retrying would repeat it, and a missing text
    // beats a duplicate (ADR 0055). The other channel's error is kept.
    await markSent(notice.id, error || undefined)
    return error ? { status: 'sent', channels, error } : { status: 'sent', channels }
  }
  await markFailed(notice.id, error)
  return { status: 'failed', channels, error }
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
