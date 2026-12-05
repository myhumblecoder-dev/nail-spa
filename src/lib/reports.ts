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
// Every new report is also logged, so the developer sees it without querying the
// table, including a report about Yoyo's own words.

import { z } from 'zod'
import { Prisma, type Role } from '@prisma/client'
import { prisma } from '@/lib/db'
import { now } from '@/lib/clock'
import { notifyOwner } from '@/lib/notify'
import { noticeKey } from '@/lib/notices'
import { personName } from '@/lib/personName'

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

  try {
    const report = await prisma.contentReport.create({
      data: { reporterId: reporter.id, messageId: message.id, reason: input.reason ?? null, createdAt: now() },
      select: { id: true },
    })
    // Ids and the role only: the text and the names stay in the database.
    console.warn(`[reports] content report ${report.id} on message ${message.id} by ${reporter.role.toLowerCase()}`)
  } catch (error) {
    const code = prismaCode(error)
    // Deleted since the lookup (an account deletion wipes its thread): gone, like any missing message.
    if (code === 'P2003') return { ok: false }
    if (code !== 'P2002') throw error
    // P2002: already reported. Fall through, so a push that failed the first time is retried.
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
  }
  return { ok: true }
}
