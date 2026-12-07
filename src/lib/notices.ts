// The send ledger (architecture §6.2, ADRs 0055 and 0075). Every notice has a
// key naming the *event*; a send first claims that key by inserting a Notice
// row, and the unique index on `key` is what stops two runs sending anything
// twice. The same key is the in-app record line's `Message.noticeKey`.

import { z } from 'zod'
import { Prisma, type Notice } from '@prisma/client'
import { prisma } from '@/lib/db'
import { now } from '@/lib/clock'
import type { PushMessage } from '@/lib/providers/types'

/** A failed notice is retried until it has had this many attempts. */
export const MAX_ATTEMPTS = 3
const ERROR_CHARS = 500

/**
 * The tick resends a failed row once this long has passed since its last
 * attempt (ADR 0117): an inline send that failed a moment before a tick is
 * not hammered twice in a row. With an hourly tick it is rarely the limit.
 */
export const RETRY_BACKOFF_MS = 5 * 60_000

/**
 * A row `claimed` this long is taken to be lost with its function (a send
 * takes seconds; APNs and Resend time out at 10 s), and the tick takes it
 * back (ADR 0117, amending ADR 0055).
 */
export const STUCK_AFTER_MS = 10 * 60_000

/** At most this many rows a tick, so a backlog of slow providers can't run the tick out of time. */
const RETRY_BATCH = 20

const STUCK_ERROR = 'stuck: claimed past the timeout'

/**
 * What a row is resent from (ADR 0117). `notify`: the rendered push and the
 * client's record line (null when the event leaves none) for a user id;
 * delivery re-reads that user's devices and status. `email`: the developer's
 * email as sent. Never the address: nothing it is built from carries it.
 */
export type NoticePayload =
  | { kind: 'notify'; to: string; event: string; push: PushMessage; line: string | null }
  | { kind: 'email'; to: string; subject: string; text: string }

const PayloadSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('notify'),
    to: z.string().min(1),
    event: z.string().min(1),
    push: z.object({
      title: z.string(),
      body: z.string(),
      route: z.string().min(1),
      threadId: z.string().optional(),
      collapseId: z.string().optional(),
    }),
    line: z.string().nullable(),
  }),
  z.object({ kind: z.literal('email'), to: z.string().min(1), subject: z.string(), text: z.string() }),
])

/** A stored payload read back, or null when there is none or it isn't one this code wrote. */
export function readPayload(json: Prisma.JsonValue | null): NoticePayload | null {
  const parsed = PayloadSchema.safeParse(json)
  return parsed.success ? parsed.data : null
}

/**
 * What a notice owes (ADR 0110): the client's in-app record line and/or a
 * push. A row from before may say `sms`: re-claimed, notify() owes the record
 * line in its place (notify.ts, owedChannels). `email` is a send to the
 * developer, never to a user, and never goes through notify() (email.ts, ADR 0114).
 */
export type NoticeChannel = 'record' | 'push' | 'record+push' | 'email'

/** Keys name the event, never the attempt. */
export const noticeKey = {
  bookingConfirm: (bookingId: string) => `booking-confirm:${bookingId}`,
  /** `n` is the booking's change count after this change: every change earns one notice. */
  bookingChange: (bookingId: string, n: number) => `booking-change:${bookingId}:${n}`,
  /** A booking is cancelled at most once, so the id alone names the event. */
  bookingCancel: (bookingId: string) => `booking-cancel:${bookingId}`,
  /** The no-show that paused the client; a booking is marked a no-show at most once. */
  bookingPaused: (bookingId: string) => `booking-paused:${bookingId}`,
  ownerNewBooking:(bookingId: string) => `owner-new-booking:${bookingId}`,
  ownerBookingMoved: (bookingId: string, n: number) => `owner-booking-moved:${bookingId}:${n}`,
  ownerBookingCancelled: (bookingId: string) => `owner-booking-cancelled:${bookingId}`,
  /** Includes the visit date, so a visit moved after its reminder is reminded again (ADR 0071). */
  reminder: (bookingId: string, date: string) => `reminder:${bookingId}:${date}`,
  briefing: (date: string) => `briefing:${date}`,
  unpaid: (date: string) => `unpaid:${date}`,
  requestCard: (requestId: string) => `request-card:${requestId}`,
  /** An invite admits at most once, so its id alone names the event (ADR 0110, Q5). */
  ownerNewMember: (inviteId: string) => `owner-new-member:${inviteId}`,
  /** A request is decided at most once (ADR 0097), so the id alone names the event. */
  requestApproved: (requestId: string) => `request-approved:${requestId}`,
  requestDeclined: (requestId: string) => `request-declined:${requestId}`,
  /** One per message, whichever side wrote it: ids are unique across the table (ADR 0093). */
  message: (messageId: string) => `message:${messageId}`,
  // No `message-report` key: nothing has sent one since ADR 0115, and rows
  // already keyed so stay valid (nothing reads a key back but the sweep's
  // allowlist, which leaves them alone).
  /** The developer's email about a client's report (ADR 0114): one per report row. */
  reportEmail: (reportId: string) => `report-email:${reportId}`,
  /** "X says she knows you": one ask per confirmation, inline or from the cron (ADR 0098). */
  vouchAsk: (confirmationId: string) => `vouch-ask:${confirmationId}`,
  /**
   * Not a send: the outcome of revoking a deleted user's Apple tokens, kept
   * in the ledger so a failure is visible (ADR 0105). A user is deleted once.
   */
  appleRevoke: (userId: string) => `apple-revoke:${userId}`,
} as const

/** What a scheduled job did with its sends: the cron tick reports one per job. */
export type NoticeTally = { sent: number; skipped: number; failed: number }

export const emptyTally = (): NoticeTally => ({ sent: 0, skipped: 0, failed: 0 })

/** Counts one notify outcome (or a job's own skip, such as a race another tick won). */
export function tally(t: NoticeTally, result: { status: keyof NoticeTally }): void {
  t[result.status] += 1
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002'
}

/**
 * Claims `key` for this run. Returns the row to send under, or null when
 * another run owns the key: skip.
 *
 * A key whose earlier send failed (and has attempts left) is taken back with
 * one conditional update, so re-running the same notify is how a retry
 * happens, and two retries racing for one failed row cannot both win it. A
 * `claimed` row is never taken back: that send may have gone out before its
 * run crashed, and a missing notice beats a duplicate (ADR 0055).
 */
export async function claim(key: string, channel: NoticeChannel, payload?: NoticePayload): Promise<Notice | null> {
  // Only a key on the tick's allowlist keeps a payload: a row without one is
  // never due for the sweep, so a job-owned notice is left to its job.
  const stored = payload && tickResends(key) ? { payload } : {}
  try {
    return await prisma.notice.create({ data: { key, channel, status: 'claimed', ...stored } })
  } catch (error) {
    if (!isUniqueViolation(error)) throw error
  }
  // The stored channel is kept: after a partial delivery it names only what is
  // still owed, and the caller sends only that (ADR 0075).
  const retaken = await prisma.notice.updateMany({
    where: { key, status: 'failed', attempts: { lt: MAX_ATTEMPTS } },
    data: { status: 'claimed', ...stored },
  })
  if (retaken.count === 0) return null
  return prisma.notice.findUnique({ where: { key } })
}

// The payload is only for a resend: once nothing more will be sent it goes,
// so a sent row keeps no copy of a name or a message.
export async function markSent(id: string): Promise<void> {
  await prisma.notice.update({
    where: { id },
    data: { status: 'sent', attempts: { increment: 1 }, sentAt: now(), lastError: null, payload: Prisma.DbNull },
  })
}

/**
 * Logged once per row, when its last attempt fails: ids and the event (the
 * key names both) and the channel, never the error text or the message. A
 * report email given up is the one a person must act on (ADR 0114), so its
 * line says so in capitals.
 */
function logGiveUp(row: Pick<Notice, 'id' | 'key' | 'channel' | 'attempts'>): void {
  if (row.channel === 'email') {
    console.error(
      `[notices] REPORT EMAIL GIVEN UP: notice ${row.id} (${row.key}) after ${row.attempts} attempts; read the report in the database`
    )
  } else {
    console.error(`[notices] gave up on notice ${row.id} (${row.key}, ${row.channel}) after ${row.attempts} attempts`)
  }
}

/**
 * `owed`: the channels that did not get through. After a partial delivery the
 * row is narrowed to them, so a retry sends only those and never repeats the
 * channel that worked (ADR 0075).
 */
export async function markFailed(
  notice: Pick<Notice, 'id' | 'key' | 'channel' | 'attempts'>,
  error: string,
  owed?: NoticeChannel
): Promise<void> {
  // The row is this run's (claimed), so its attempt count is known: whether
  // this is the last attempt is decided here, and the payload goes in the
  // same update that spends it. Only this call sees it spent: logged once.
  const spent = notice.attempts + 1 >= MAX_ATTEMPTS
  await prisma.notice.update({
    where: { id: notice.id },
    data: {
      status: 'failed',
      attempts: { increment: 1 },
      lastError: error.slice(0, ERROR_CHARS),
      ...(owed ? { channel: owed } : {}),
      ...(spent ? { payload: Prisma.DbNull } : {}),
    },
  })
  if (spent) logGiveUp({ ...notice, channel: owed ?? notice.channel, attempts: notice.attempts + 1 })
}

/**
 * Spends a claimed row at once, without sending: its payload can't be read
 * (`loud`, a fault), or what it says is no longer true or too old (quiet:
 * ADR 0117 gives a stale notice up by design, with ids and the reason only).
 */
export async function markGivenUp(
  row: Pick<Notice, 'id' | 'key' | 'channel'>,
  reason: string,
  { loud }: { loud: boolean }
): Promise<void> {
  await prisma.notice.update({
    where: { id: row.id },
    data: { status: 'failed', attempts: MAX_ATTEMPTS, lastError: reason.slice(0, ERROR_CHARS), payload: Prisma.DbNull },
  })
  if (loud) logGiveUp({ ...row, attempts: MAX_ATTEMPTS })
  else console.info(`[notices] not resending notice ${row.id} (${row.key}): ${reason}`)
}

/**
 * The inline sends the tick may resend (ADR 0117), by the key's event: each
 * has a "still true" check in noticeTruth.ts. Everything else is left to the
 * job that owns its key, which re-checks before it sends (reminder,
 * briefing, unpaid nudge, request card, vouch ask, the cron's decline), or is
 * not a send at all (apple-revoke). An unknown key is never resent.
 */
export const TICK_RESENT_EVENTS = [
  'booking-confirm',
  'booking-change',
  'booking-cancel',
  'booking-paused',
  'owner-new-booking',
  'owner-booking-moved',
  'owner-booking-cancelled',
  'owner-new-member',
  'request-approved',
  'request-declined',
  'message',
  'report-email',
] as const
export type TickResentEvent = (typeof TICK_RESENT_EVENTS)[number]

/** The event a key names (the part before its first `:`), and its ids. */
export function parseKey(key: string): { event: string; ids: string[] } {
  const [event, ...ids] = key.split(':')
  return { event, ids }
}

export function tickResends(key: string): boolean {
  return (TICK_RESENT_EVENTS as readonly string[]).includes(parseKey(key).event)
}

/**
 * Nothing older than this is resent (ADR 0117), whatever it is. Three hours
 * covers all three attempts at an hourly tick: a send that fails just inside
 * one tick's backoff has its third try a little over two hours later.
 */
export const MAX_RESEND_AGE_MS = 3 * 60 * 60_000

/**
 * Of `keys`, the ones a job still owes a send: no row yet (the send was lost
 * before its claim, e.g. with an `after()` or a crashed tick), or `failed`
 * with attempts left. A `sent`, `claimed` or spent row is not owed, the same
 * rule `claim` applies, so a job can skip those without a notify call each.
 */
export async function owedKeys(keys: string[]): Promise<Set<string>> {
  if (keys.length === 0) return new Set()
  const rows = await prisma.notice.findMany({
    where: { key: { in: keys } },
    select: { key: true, status: true, attempts: true },
  })
  const settled = new Set(
    rows.filter((r) => !(r.status === 'failed' && r.attempts < MAX_ATTEMPTS)).map((r) => r.key),
  )
  return new Set(keys.filter((k) => !settled.has(k)))
}

/**
 * Failed notices that still have attempts left, oldest first: a monitoring
 * list. The tick's resend queue is `dueForRetry` (ADR 0117).
 */
export function retryable(): Promise<Notice[]> {
  return prisma.notice.findMany({
    where: { status: 'failed', attempts: { lt: MAX_ATTEMPTS } },
    orderBy: { createdAt: 'asc' },
  })
}

/**
 * What the tick resends (ADR 0117), oldest first: `failed` rows with
 * attempts left and a stored payload, once `RETRY_BACKOFF_MS` has passed since
 * their last attempt; and rows `claimed` for over `STUCK_AFTER_MS`, whose run
 * died between the claim and the outcome. A failed row with no payload (from
 * before ADR 0117) is left to the job that owns its key, as before.
 */
export function dueForRetry(at: Date): Promise<Notice[]> {
  const ago = (ms: number) => new Date(at.getTime() - ms)
  return prisma.notice.findMany({
    where: {
      OR: [
        {
          status: 'failed',
          attempts: { lt: MAX_ATTEMPTS },
          payload: { not: Prisma.DbNull },
          updatedAt: { lte: ago(RETRY_BACKOFF_MS) },
        },
        { status: 'claimed', updatedAt: { lte: ago(STUCK_AFTER_MS) } },
      ],
    },
    orderBy: { createdAt: 'asc' },
    take: RETRY_BATCH,
  })
}

/**
 * Takes `row` (from `dueForRetry`) for this run, or null when there is nothing
 * to send now. One conditional update decides, so of two ticks (or a tick and
 * the job that owns the key) exactly one wins the row.
 *
 * A failed row is taken back as `claim` does. A stuck `claimed` row is taken
 * only if no write touched it since it was read (same `updatedAt`), and its
 * lost attempt is counted, so a send that keeps dying still runs out. Without
 * a payload it is only marked failed, for its job to retry; with its last
 * attempt spent it is given up. A stuck send may have gone out before its run
 * died: the record line is unique per key, the email carries the key as
 * Resend's idempotency key and the push as its `apns-collapse-id`, so a resend
 * shows once (ADR 0117).
 */
export async function retake(row: Notice): Promise<Notice | null> {
  if (row.status === 'failed') {
    const taken = await prisma.notice.updateMany({
      where: { id: row.id, status: 'failed', attempts: { lt: MAX_ATTEMPTS } },
      data: { status: 'claimed' },
    })
    return taken.count === 1 ? prisma.notice.findUnique({ where: { id: row.id } }) : null
  }

  const spent = row.attempts + 1 >= MAX_ATTEMPTS
  const resend = row.payload !== null && !spent
  const taken = await prisma.notice.updateMany({
    where: { id: row.id, status: 'claimed', updatedAt: row.updatedAt },
    data: {
      status: resend ? 'claimed' : 'failed',
      attempts: { increment: 1 },
      lastError: STUCK_ERROR,
      ...(spent ? { payload: Prisma.DbNull } : {}),
    },
  })
  if (taken.count === 0) return null
  if (spent) logGiveUp({ ...row, attempts: row.attempts + 1 })
  return resend ? prisma.notice.findUnique({ where: { id: row.id } }) : null
}
