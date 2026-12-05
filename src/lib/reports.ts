// Reporting a message (App Store guideline 1.2, ADR 0113). The only thing a
// person here can write that someone else reads is a message: the request
// card and the briefing are fixed templates (ADR 0111), so there is no
// generated text to report.
//
// Who can report what follows who can see what. A client sees only her own
// thread, so she can report Yoyo's messages there. Yoyo sees every thread, so
// she can report any client's message. Nobody reports their own message or a
// system line (the studio's record of a notice, ADR 0110). Every refusal is
// the same `{ok:false}`, which the route turns into one 404: a message id in
// someone else's thread looks exactly like one that doesn't exist.
//
// What a report leads to: Yoyo is the moderator, and removal is the block
// (POST /api/v1/owner/clients/[id]/remove). A client's report pushes her, so
// she sees it the same day; her own report is a record and nothing more,
// because the action open to her is removal, which needs no second step.
// A client's report is always about Yoyo's own words, so it is also emailed
// to the developer at the support address (ADR 0114): someone other than the
// person reported sees it. Every new report is also logged.

import { z } from 'zod'
import { Prisma, type Role } from '@prisma/client'
import { prisma } from '@/lib/db'
import { now } from '@/lib/clock'
import { notifyOwner } from '@/lib/notify'
import { noticeKey } from '@/lib/notices'
import { personName } from '@/lib/personName'
import { getSettings } from '@/lib/settings'
import { sendEmailOnce } from '@/lib/email'
import { SUPPORT_EMAIL } from '@/lib/contact'
import { appRoute } from '@/lib/links'
import { formatTime, studioDateAndMinute } from '@/lib/studioTime'

const DAY = 24 * 60 * 60 * 1000

/**
 * A fixed list rather than free text: nothing a reporter types is stored or
 * shown, so the report itself can't carry abuse, a number or a link, and the
 * iOS menu stays one tap. Adding a value later is additive.
 */
export const REPORT_REASONS = ['offensive', 'harassment', 'spam', 'other'] as const
export type ReportReason = (typeof REPORT_REASONS)[number]

/** `{messageId, reason?}`. A cuid is 25 characters; 64 leaves room and caps the lookup. */
export const ReportBody = z.object({
  messageId: z.string().trim().min(1).max(64),
  reason: z.enum(REPORT_REASONS).optional(),
})
export type ReportInput = z.infer<typeof ReportBody>

/**
 * `reports:user:<id>`, 20 a day. A thread holds a handful of messages a day,
 * so this is far above honest use and only caps a script (or a pile of pushes
 * to Yoyo). Counted before any lookup, so the limit says nothing about a message.
 */
export const REPORT_LIMIT = { limit: 20, windowMs: DAY, key: (userId: string) => `reports:user:${userId}` }

export type Reporter = { id: string; role: Role; name: string | null }
export type ReportableMessage = { clientId: string; fromOwner: boolean; system: boolean }

/** Pure: whether `reporter` may report `message` (null when there is no such message). */
export function canReport(reporter: Pick<Reporter, 'id' | 'role'>, message: ReportableMessage | null): boolean {
  if (!message || message.system) return false
  if (reporter.role === 'OWNER') return !message.fromOwner
  return message.clientId === reporter.id && message.fromOwner
}

function prismaCode(error: unknown): string | null {
  return error instanceof Prisma.PrismaClientKnownRequestError ? error.code : null
}

// Typed by a person and quoted in a push in the studio's voice, so checked
// again rather than trusted (a stored name may predate the strict rule).
function safeFirstName(name: string | null): string | null {
  const safe = personName(name, { min: 1 })
  return safe ? safe.split(' ')[0] : null
}

/** What the developer's email is built from: ids and facts, never the message, a phone, an email or the address. */
export type ReportEmailFacts = {
  reportId: string
  messageId: string
  /** The thread's client, for the route Yoyo's app opens it on. */
  clientId: string
  reporterRole: Role
  /** As stored; only a first name that passes personName is shown. */
  reporterName: string | null
  reason: string | null
  createdAt: Date
  /** Settings.timezone, so the time reads as the studio's. */
  timezone: string
}

/**
 * The developer's email about a report: a fixed template (ADR 0111, ADR
 * 0114). The subject holds the report id only, so nothing a person typed
 * reaches a mail list view.
 */
export function reportEmail(f: ReportEmailFacts): { subject: string; text: string } {
  const { date, minute } = studioDateAndMinute(f.createdAt, f.timezone)
  const client = f.reporterRole === 'CLIENT'
  return {
    subject: `Nail Spa: ${client ? 'a client' : 'Yoyo'} reported a message (report ${f.reportId})`,
    text: [
      `${client ? "A client reported one of Yoyo's messages" : "Yoyo reported a client's message"}. Look within 24 hours.`,
      '',
      `Report: ${f.reportId}`,
      `Message: ${f.messageId}`,
      `Reporter: ${f.reporterRole.toLowerCase()}, ${safeFirstName(f.reporterName) ?? 'name withheld'}`,
      `Reason: ${f.reason ?? 'none given'}`,
      `Time: ${date} ${formatTime(minute)} studio time (${f.timezone}), ${f.createdAt.toISOString()}`,
      `Thread: ${appRoute.ownerThread(f.clientId)}`,
      '',
      'The message itself is not in this email. Read it in the ContentReport and Message tables.',
    ].join('\n'),
  }
}

type StoredReport = { id: string; createdAt: Date; reason: string | null }
const reportSelect = { id: true, createdAt: true, reason: true } as const

/**
 * Emails the developer about a client's report, once per report row
 * (`report-email:<reportId>` in the Notice ledger, so a repeat retries a
 * failed send and never repeats a sent one). Not for the demo account, like
 * every owner alert about it, and not while no support address is set.
 */
async function emailDeveloper(reporter: Reporter, report: StoredReport, message: { id: string; clientId: string }) {
  if (!SUPPORT_EMAIL) {
    console.warn(`[reports] no SUPPORT_EMAIL: report ${report.id} not emailed`)
    return
  }
  const user = await prisma.user.findUnique({ where: { id: reporter.id }, select: { isDemo: true } })
  if (user?.isDemo) return

  const { timezone } = await getSettings()
  const content = reportEmail({
    reportId: report.id,
    messageId: message.id,
    clientId: message.clientId,
    reporterRole: reporter.role,
    reporterName: reporter.name,
    reason: report.reason,
    createdAt: report.createdAt,
    timezone,
  })
  const result = await sendEmailOnce(noticeKey.reportEmail(report.id), { to: SUPPORT_EMAIL, ...content })
  if (result.status === 'failed') console.error(`[reports] report ${report.id} email failed: ${result.error}`)
}

/**
 * Records `reporter`'s report of `input.messageId`. `{ok:true}` for a new
 * report and for a repeat (unique on reporter and message, so a repeat adds
 * nothing); `{ok:false}` for every refusal, the same whatever the reason.
 */
export async function reportMessage(reporter: Reporter, input: ReportInput): Promise<{ ok: boolean }> {
  const message = await prisma.message.findUnique({
    where: { id: input.messageId },
    select: { id: true, clientId: true, fromOwner: true, system: true },
  })
  if (!message || !canReport(reporter, message)) return { ok: false }

  let report: StoredReport | null = null
  try {
    report = await prisma.contentReport.create({
      data: { reporterId: reporter.id, messageId: message.id, reason: input.reason ?? null, createdAt: now() },
      select: reportSelect,
    })
    // Ids and the role only: the text and the names stay in the database.
    console.warn(`[reports] content report ${report.id} on message ${message.id} by ${reporter.role.toLowerCase()}`)
  } catch (error) {
    const code = prismaCode(error)
    // Deleted since the lookup (an account deletion wipes its thread): gone, like any missing message.
    if (code === 'P2003') return { ok: false }
    if (code !== 'P2002') throw error
    // P2002: already reported. Fall through, so a push or email that failed the first time is retried.
  }

  if (reporter.role === 'CLIENT') {
    // After the write and never undoing it: a failed push is in the Notice
    // ledger, and the same key on a repeat retries it rather than sending twice.
    try {
      await notifyOwner('owner_message_reported', {
        key: noticeKey.messageReport(message.id, reporter.id),
        data: { clientId: reporter.id, clientName: safeFirstName(reporter.name) ?? 'A client' },
      })
    } catch (error) {
      console.error('[reports] report push failed', error instanceof Error ? error.message : String(error))
    }

    // The same rule for the developer's email, keyed by the stored report, so
    // a repeat finds the first row and its key.
    try {
      report ??= await prisma.contentReport.findUnique({
        where: { reporterId_messageId: { reporterId: reporter.id, messageId: message.id } },
        select: reportSelect,
      })
      if (report) await emailDeveloper(reporter, report, message)
    } catch (error) {
      console.error('[reports] report email failed', error instanceof Error ? error.message : String(error))
    }
  }
  return { ok: true }
}
