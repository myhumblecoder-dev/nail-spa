// The send ledger (architecture §6.2, ADRs 0055 and 0075). Every notice has a
// key naming the *event*; a send first claims that key by inserting a Notice
// row, and the unique index on `key` is what stops two runs sending anything
// twice. The same key is the in-app record line's `Message.noticeKey`.

import { Prisma, type Notice } from '@prisma/client'
import { prisma } from '@/lib/db'
import { now } from '@/lib/clock'

/** A failed notice is retried until it has had this many attempts. */
export const MAX_ATTEMPTS = 3
const ERROR_CHARS = 500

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
  /** A person reports a message at most once (ContentReport is unique on the pair, ADR 0113). */
  messageReport: (messageId: string, reporterId: string) => `message-report:${messageId}:${reporterId}`,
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
export async function claim(key: string, channel: NoticeChannel): Promise<Notice | null> {
  try {
    return await prisma.notice.create({ data: { key, channel, status: 'claimed' } })
  } catch (error) {
    if (!isUniqueViolation(error)) throw error
  }
  // The stored channel is kept: after a partial delivery it names only what is
  // still owed, and the caller sends only that (ADR 0075).
  const retaken = await prisma.notice.updateMany({
    where: { key, status: 'failed', attempts: { lt: MAX_ATTEMPTS } },
    data: { status: 'claimed' },
  })
  if (retaken.count === 0) return null
  return prisma.notice.findUnique({ where: { key } })
}

export async function markSent(id: string): Promise<void> {
  await prisma.notice.update({
    where: { id },
    data: { status: 'sent', attempts: { increment: 1 }, sentAt: now(), lastError: null },
  })
}

/**
 * `owed`: the channels that did not get through. After a partial delivery the
 * row is narrowed to them, so a retry sends only those and never repeats the
 * channel that worked (ADR 0075).
 */
export async function markFailed(id: string, error: string, owed?: NoticeChannel): Promise<void> {
  await prisma.notice.update({
    where: { id },
    data: {
      status: 'failed',
      attempts: { increment: 1 },
      lastError: error.slice(0, ERROR_CHARS),
      ...(owed ? { channel: owed } : {}),
    },
  })
}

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
 * list for the S11 health check, not a resend queue. A row holds no message,
 * so it cannot be resent from here; scheduled jobs retry by re-running their
 * due job, which calls notify() with the same key (ADR 0075).
 */
export function retryable(): Promise<Notice[]> {
  return prisma.notice.findMany({
    where: { status: 'failed', attempts: { lt: MAX_ATTEMPTS } },
    orderBy: { createdAt: 'asc' },
  })
}
