// The one place that sends a notice (architecture §9). It decides the channels
// per event, builds the words from copy.ts, claims the Notice key (ADR 0055)
// and sends through the provider seams (ADR 0056).
//
// Every notice is an APNs push plus, for a client, an in-app record: a system
// line in their thread with Yoyo (ADR 0110, Q7). There are no texts.
//
// | Event                        | To     | Push | Record             | Route                     |
// |------------------------------|--------|------|--------------------|---------------------------|
// | booking_confirmed            | client | yes  | yes                | /bookings/<id>            |
// | booking_changed              | client | yes  | yes                | /bookings/<id>            |
// | reminder                     | client | yes  | yes                | /bookings/<id>            |
// | booking_cancelled_by_client  | client | yes  | yes                | /bookings/<id>            |
// | booking_cancelled_by_owner   | client | yes  | yes                | /bookings/<id>            |
// | booking_paused               | client | yes  | yes                | /messages                 |
// | request_approved             | client | yes  | yes                | /messages                 |
// | member_confirmation_ask      | client | yes  | - (the Visit card) | /confirmations/<id>       |
// | request_declined             | client | yes  | - (stage screen)   | /messages                 |
// | message_from_owner           | client | yes  | - (the message)    | /messages                 |
// | owner_request_card           | owner  | yes  | -                  | /owner/requests/<id>      |
// | owner_new_member             | owner  | yes  | -                  | /owner/today              |
// | owner_new_booking            | owner  | yes  | -                  | /owner/calendar/<date>    |
// | owner_booking_moved          | owner  | yes  | -                  | /owner/calendar/<date>    |
// | owner_booking_cancelled      | owner  | yes  | -                  | /owner/calendar/<date>    |
// | owner_new_message            | owner  | yes  | -                  | /owner/threads/<clientId> |
// | owner_message_reported       | owner  | yes  | -                  | /owner/threads/<clientId> | (unused, ADR 0115)
// | owner_briefing               | owner  | yes  | -                  | /owner/briefing/<date>    |
// | owner_unpaid_nudge           | owner  | yes  | -                  | /owner/today              |
//
// There is no `removed` notice: removal deletes the person's devices and they
// have no thread; the stage screen is their record. There is no invite
// notice: the inviter shares the link.
//
// A push goes to every device token the user has. A record line goes only to
// an ACTIVE client: a requester, a removed or a deleted person has no thread.
// Owner alerts about the App Review demo account are skipped. A notice with no
// channel left (no device and no record) is skipped without claiming its key,
// so it can still go out later.
//
// Retries (ADR 0075): a notice is `sent` only when every channel it owes got
// through. Otherwise it is `failed` and its channel narrowed to what is still
// owed, so calling notify again with the same key sends only that: a retry
// never writes a second line (and `Message.noticeKey` is unique besides) or
// repeats a push that worked. The claim stores the rendered push and line
// with the recipient (ADR 0117), so the cron tick resends any failed row, and
// any row left `claimed` by a run that died, through resendNotice() under the
// same key; scheduled jobs still also retry by re-running their due job.
// Every push carries its key as `apns-collapse-id`, so a push resent after a
// run died between APNs and markSent replaces the first on the phone.

import { Prisma, type Notice } from '@prisma/client'
import { prisma } from '@/lib/db'
import { now } from '@/lib/clock'
import { getSettings } from '@/lib/settings'
import { claim, markFailed, markSent, type NoticeChannel, type NoticePayload } from '@/lib/notices'
import { getProviders, type PushMessage } from '@/lib/providers'
import { lockLiveUser } from '@/lib/liveUser'
import { appRoute, isAppRoute } from '@/lib/links'
import * as copy from '@/lib/copy'
import type { BriefingVisit, PushCopy, StudioNames } from '@/lib/copy'

export type EventData = {
  booking_confirmed: { bookingId: string; date: string; startMinute: number; serviceName: string; priceCents: number }
  booking_changed: { bookingId: string; date: string; startMinute: number }
  reminder: { bookingId: string; startMinute: number; serviceName: string }
  booking_cancelled_by_client: { bookingId: string; date: string }
  booking_cancelled_by_owner: { bookingId: string; date: string }
  member_confirmation_ask: { confirmationId: string; requesterName: string }
  request_approved: Record<string, never>
  request_declined: Record<string, never>
  booking_paused: Record<string, never>
  message_from_owner: { text: string }
  owner_request_card: { requestId: string; requesterName: string; confirmed: number; asked: number }
  /** First names that already passed personName, or its neutral fallbacks (invites.ts). */
  owner_new_member: { memberId: string; memberName: string; inviterName: string }
  owner_new_booking: { clientId: string; clientName: string; date: string; startMinute: number; serviceName: string }
  owner_booking_moved: { clientId: string; clientName: string; date: string; startMinute: number }
  owner_booking_cancelled: { clientId: string; clientName: string; date: string }
  owner_new_message: { clientId: string; clientName: string; text: string }
  /** `clientName`: the reporter's first name after personName, or "A client" (reports.ts). */
  owner_message_reported: { clientId: string; clientName: string }
  owner_briefing: { date: string; visit: BriefingVisit | null; notes: number }
  owner_unpaid_nudge: { clientId: string; clientName: string; count: number }
}

export type NotifyEvent = keyof EventData

// Builders get the studio's names only, never the address (copy.ts).
type EventSpec<D> = {
  push: (studio: StudioNames, data: D) => PushCopy
  route: (data: D) => string
  /** The client's in-app record line. Absent: the event leaves none. */
  record?: (studio: StudioNames, data: D) => string
  /** The client an owner alert is about, for the demo-account skip. */
  aboutClient?: (data: D) => string
}

export const EVENTS: { [E in NotifyEvent]: EventSpec<EventData[E]> } = {
  booking_confirmed: {
    push: (_s, d) => copy.bookingConfirmedPush(d),
    record: (_s, d) => copy.bookingConfirmedRecord(d),
    route: (d) => appRoute.booking(d.bookingId),
  },
  booking_changed: {
    push: (_s, d) => copy.bookingChangedPush(d),
    record: (_s, d) => copy.bookingChangedRecord(d),
    route: (d) => appRoute.booking(d.bookingId),
  },
  reminder: {
    push: (s, d) => copy.reminderPush(s, d),
    record: (_s, d) => copy.reminderRecord(d),
    route: (d) => appRoute.booking(d.bookingId),
  },
  booking_cancelled_by_client: {
    push: (_s, d) => copy.cancelledByClientPush(d),
    record: (_s, d) => copy.cancelledByClientRecord(d),
    route: (d) => appRoute.booking(d.bookingId),
  },
  booking_cancelled_by_owner: {
    push: (s, d) => copy.cancelledByOwnerPush(s, d),
    record: (s, d) => copy.cancelledByOwnerRecord(s, d),
    route: (d) => appRoute.booking(d.bookingId),
  },
  booking_paused: {
    push: (s) => copy.bookingPausedPush(s),
    record: (s) => copy.bookingPausedRecord(s),
    route: () => appRoute.messages,
  },
  // Its lasting record is the "Quick question" card on Visit.
  member_confirmation_ask: {
    push: (_s, d) => copy.memberAskPush(d),
    route: (d) => appRoute.confirmation(d.confirmationId),
  },
  request_approved: {
    push: () => copy.requestApprovedPush(),
    record: () => copy.requestApprovedRecord(),
    route: () => appRoute.messages,
  },
  // Never admitted, so no thread: the stage screen is the record. The app
  // holds the route until the stage is active, so it opens on that screen.
  request_declined: {
    push: (s) => copy.requestDeclinedPush(s),
    route: () => appRoute.messages,
  },
  // The message is its own record.
  message_from_owner: {
    push: (s, d) => copy.messageFromOwnerPush(s, d),
    route: () => appRoute.messages,
  },
  // Owner alerts are push only (ADR 0110): her own screens are her record.
  owner_request_card: {
    push: (_s, d) => copy.requestCardPush(d),
    route: (d) => appRoute.ownerRequest(d.requestId),
  },
  owner_new_member: {
    push: (_s, d) => copy.newMemberPush(d),
    route: () => appRoute.ownerToday,
    aboutClient: (d) => d.memberId,
  },
  owner_new_booking: {
    push: (_s, d) => copy.newBookingPush(d),
    route: (d) => appRoute.ownerCalendar(d.date),
    aboutClient: (d) => d.clientId,
  },
  owner_booking_moved: {
    push: (_s, d) => copy.bookingMovedPush(d),
    route: (d) => appRoute.ownerCalendar(d.date),
    aboutClient: (d) => d.clientId,
  },
  owner_booking_cancelled: {
    push: (_s, d) => copy.ownerCancellationPush(d),
    route: (d) => appRoute.ownerCalendar(d.date),
    aboutClient: (d) => d.clientId,
  },
  owner_new_message: {
    push: (_s, d) => copy.ownerMessagePush(d),
    route: (d) => appRoute.ownerThread(d.clientId),
    aboutClient: (d) => d.clientId,
  },
  // A client reported one of her messages (ADR 0113). Nothing sends it since
  // ADR 0115: a client's report goes to the developer by email only. Kept so
  // the event, its copy and the Notice rows already keyed for it stay
  // well-defined; no code reads a Notice by its event.
  owner_message_reported: {
    push: (_s, d) => copy.messageReportedPush(d),
    route: (d) => appRoute.ownerThread(d.clientId),
    aboutClient: (d) => d.clientId,
  },
  owner_briefing: {
    push: (_s, d) => copy.briefingPush(d),
    route: (d) => appRoute.ownerBriefing(d.date),
  },
  owner_unpaid_nudge: {
    push: (_s, d) => copy.unpaidNudgePush(d),
    route: () => appRoute.ownerToday,
    aboutClient: (d) => d.clientId,
  },
}

/** `record`: the system line in the client's thread. Always written before the push. */
export type Channel = 'record' | 'push'
export type SkipReason = 'duplicate' | 'no_channel' | 'no_recipient' | 'demo'
export type NotifyResult =
  | { status: 'sent'; channels: Channel[] }
  /** `delivered`: channels that got through; the Notice now owes only the rest. */
  | { status: 'failed'; channels: Channel[]; delivered: Channel[]; error: string }
  | { status: 'skipped'; reason: SkipReason }

/** A user id. */
export type Recipient = string

const recipientSelect = {
  id: true,
  role: true,
  status: true,
  deviceTokens: { select: { token: true, apnsEnv: true } },
} as const

type Target = {
  userId: string
  /** An ACTIVE client: the only kind of person with a thread to write in. */
  hasThread: boolean
  devices: { token: string; apnsEnv: string }[]
}

async function resolve(to: Recipient): Promise<Target | null> {
  const user = await prisma.user.findUnique({ where: { id: to }, select: recipientSelect })
  return (
    user && {
      userId: user.id,
      hasThread: user.role === 'CLIENT' && user.status === 'ACTIVE',
      devices: user.deviceTokens,
    }
  )
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** The record goes first: it is the one every client gets, device or not. */
const CHANNEL_ORDER: Channel[] = ['record', 'push']

/**
 * What a claimed Notice row owes, record first. A row written before ADR 0110
 * may owe `sms`: the client's record line is what replaces the text. Anything
 * else unknown is kept, so it is reported unreachable rather than dropped.
 */
function owedChannels(stored: string): string[] {
  const owed = new Set(stored.split('+').map((c) => (c === 'sms' ? 'record' : c)))
  return [...CHANNEL_ORDER.filter((c) => owed.delete(c)), ...owed].filter((c) => c !== '')
}

/**
 * `tickRetry: false`: store no payload, so the tick's sweep never resends
 * this send; for a key the sweep would otherwise resend whose job already
 * re-checks and retries it (the cron's decline, ADR 0117).
 */
export type NotifyOptions<E extends NotifyEvent> = { key: string; data: EventData[E]; tickRetry?: boolean }

/**
 * Sends `event` to `to` at most once per channel per `key`. Keys name the
 * event, not the attempt (`noticeKey` in notices.ts): calling again with a key
 * that failed earlier sends only the channels it still owes.
 */
export async function notify<E extends NotifyEvent>(
  to: Recipient,
  event: E,
  opts: NotifyOptions<E>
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

  const record = spec.record !== undefined && target.hasThread
  const push = target.devices.length > 0
  const channels = CHANNEL_ORDER.filter((c) => (c === 'record' ? record : push))
  if (channels.length === 0) return { status: 'skipped', reason: 'no_channel' }

  // Words and route are built before the claim, so a bug here throws without
  // stranding a claimed key that would block the real send.
  const studio = await getSettings()
  const line = record ? spec.record!(studio, data) : null
  const message: PushMessage = { ...spec.push(studio, data), route: spec.route(data), collapseId: key }
  if (!isAppRoute(message.route)) throw new Error(`${event}: push route ${message.route} is not in the route table`)

  // What the tick resends from if this attempt fails or its run dies (ADR
  // 0117); claim() keeps it only for a key on the tick's allowlist.
  const payload: NoticePayload | undefined =
    opts.tickRetry === false ? undefined : { kind: 'notify', to, event, push: message, line }
  const notice = await claim(key, channels.join('+') as NoticeChannel, payload)
  if (!notice) return { status: 'skipped', reason: 'duplicate' }

  return deliver(notice, target, line, message)
}

/**
 * The tick's resend of a row it has taken back (`retake`, ADR 0117): the
 * stored push and line, to the devices and thread `payload.to` has now. It
 * owes what the row says, as a re-claim in notify() does. Nothing is rebuilt,
 * so the words are the first attempt's.
 */
export async function resendNotice(
  notice: Notice,
  payload: Extract<NoticePayload, { kind: 'notify' }>
): Promise<NotifyResult> {
  const target = (await resolve(payload.to)) ?? { userId: payload.to, hasThread: false, devices: [] }
  return deliver(notice, target, target.hasThread ? payload.line : null, payload.push)
}

/**
 * Sends what a claimed row owes and records the outcome. `line`: the record
 * line, or null when none can be written now (no thread, or the event leaves none).
 */
async function deliver(notice: Notice, target: Target, line: string | null, message: PushMessage): Promise<NotifyResult> {
  const possible = CHANNEL_ORDER.filter((c) => (c === 'record' ? line !== null : target.devices.length > 0))

  // A fresh claim owes every possible channel. A re-claimed failed row owes
  // only the channels that did not get through last time (ADR 0075), so a
  // retry never repeats the one that worked.
  const owed = owedChannels(notice.channel)
  const errors: string[] = []
  const delivered: Channel[] = []
  const undelivered: string[] = []

  for (const channel of owed) {
    if (!possible.includes(channel as Channel)) {
      // Owed, but no longer possible (device gone, no longer a client): never
      // send a different channel instead.
      errors.push(`${channel}: no longer reachable`)
      undelivered.push(channel)
      continue
    }
    const ok =
      channel === 'record'
        ? await writeRecord(target.userId, notice.key, line!, errors)
        : await sendPushes(target, message, errors)
    if (ok) delivered.push(channel as Channel)
    else undelivered.push(channel)
  }

  // Never `sent` with nothing delivered: a row that owed nothing we can send
  // stays failed and visible in the ledger.
  if (undelivered.length === 0 && delivered.length > 0) {
    await markSent(notice.id)
    return { status: 'sent', channels: delivered }
  }
  const error = errors.join('; ') || 'nothing owed'
  await markFailed(notice, error, (undelivered.join('+') || undefined) as NoticeChannel | undefined)
  return { status: 'failed', channels: owed as Channel[], delivered, error }
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002'
}

/**
 * The in-app record: one system line in the client's thread, keyed by the
 * notice. Under a share lock on the user (lockLiveUser), so a line cannot land
 * after an account deletion's wipe or a removal: whether they are still an
 * ACTIVE client is read again under that lock. A line already under this key (P2002) was
 * written by an earlier attempt: delivered, never a second line.
 */
async function writeRecord(clientId: string, key: string, body: string, errors: string[]): Promise<boolean> {
  try {
    const written = await prisma.$transaction(async (tx) => {
      if (!(await lockLiveUser(tx, clientId))) return false
      // Read again under the lock: a removal holds the row FOR NO KEY UPDATE,
      // so once it commits this sees REMOVED and writes nothing.
      const user = await tx.user.findUnique({ where: { id: clientId }, select: { role: true, status: true } })
      if (user?.role !== 'CLIENT' || user.status !== 'ACTIVE') return false
      await tx.message.create({
        data: { clientId, fromOwner: true, system: true, noticeKey: key, body, createdAt: now() },
      })
      return true
    })
    if (!written) errors.push('record: no longer reachable')
    return written
  } catch (error) {
    if (isUniqueViolation(error)) return true
    errors.push(`record: ${errorText(error)}`)
    return false
  }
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
  opts: NotifyOptions<E>
): Promise<NotifyResult> {
  const owner = await prisma.user.findFirst({ where: { role: 'OWNER' }, select: { id: true } })
  if (!owner) return { status: 'skipped', reason: 'no_recipient' }
  return notify(owner.id, event, opts)
}
