// Yoyo's evening briefing (PRD §4.5 and §9, architecture §7, ADRs 0004, 0010,
// 0053, 0102). Owner-only: built by the 19:00 job (jobs/eveningBriefing.ts)
// and by GET /api/v1/owner/briefing, never by a client route.
//
// Three steps, so the model only ever sees schedule facts:
// 1. briefingFacts: computed in code from the day's visits, closed days, the
//    request queue and unpaid visits. First names, times, services, counts.
//    Never a phone, email, address or note.
// 2. narrate: ai.writeBriefing over factLines(facts), or the template (the
//    same lines joined) over the ceiling, on any error or off-schema output.
// 3. composeBriefing: code appends Yoyo's notes verbatim after the narration.
//    The notes never enter step 2 (ADR 0010).

import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db'
import { getSettings } from '@/lib/settings'
import { addDays, formatStudioDate, formatTime, todayInStudio, studioDateAndMinute } from '@/lib/studioTime'
import { owesPayment } from '@/lib/dto'
import { personName } from '@/lib/personName'
import { writeBriefing, type Narration, type SummarySource } from '@/lib/ai'
import type { BriefingVisit } from '@/lib/copy'

export type BriefingVisitFact = {
  /** For reading her notes; never in a fact line. */
  clientId: string
  firstName: string
  startMinute: number
  serviceName: string
  durationMinutes: number
}

export type BriefingFacts = {
  date: string
  closed: boolean
  /** By start time. One in practice (dayHold); the count is what was found. */
  visits: BriefingVisitFact[]
  /** Join requests waiting for Yoyo's decision. */
  pendingRequests: number
  /** Visits up to now that owe payment (the rule Today's unpaid list uses). */
  unpaid: number
}

/** Neutral stand-in for a name that is missing or not a clean person name. */
const UNNAMED = 'A client'

/** The first word of a name that passes personName, or "A client": nothing a client typed reaches the model unchecked. */
function firstNameOf(name: string | null): string {
  const clean = personName(name)
  return clean ? clean.split(' ')[0] : UNNAMED
}

// Holding the day: BOOKED, or COMPLETED when the briefing is reopened the next
// day. Cancelled and no-show visits are not coming.
const HOLDING = ['BOOKED', 'COMPLETED'] as const
// The App Review account's visits never reach Yoyo (ADR 0023).
const realClient = { client: { isDemo: false } } as const

/** The facts for studio date `date`, as of `now`. Selects no phone, email, address or note column. */
export async function briefingFacts(date: string, now: Date): Promise<BriefingFacts> {
  const { timezone } = await getSettings()
  const at = studioDateAndMinute(now, timezone)
  const today = todayInStudio(now, timezone)
  const [visits, closed, pendingRequests, candidates] = await Promise.all([
    prisma.booking.findMany({
      where: { date, status: { in: [...HOLDING] }, ...realClient },
      select: {
        clientId: true,
        startMinute: true,
        serviceName: true,
        durationMinutes: true,
        client: { select: { name: true } },
      },
      orderBy: [{ startMinute: 'asc' }, { id: 'asc' }],
    }),
    prisma.closedDay.findUnique({ where: { date } }),
    prisma.joinRequest.count({ where: { status: 'WITH_OWNER' } }),
    prisma.booking.findMany({
      where: { paidAt: null, status: { in: [...HOLDING] }, date: { lte: today }, ...realClient },
      select: { date: true, startMinute: true, durationMinutes: true, status: true, paidAt: true },
    }),
  ])
  return {
    date,
    closed: closed !== null,
    visits: visits.map((v) => ({
      clientId: v.clientId,
      firstName: firstNameOf(v.client.name),
      startMinute: v.startMinute,
      serviceName: v.serviceName,
      durationMinutes: v.durationMinutes,
    })),
    pendingRequests,
    unpaid: candidates.filter((b) => owesPayment(b, { today, minute: at.minute })).length,
  }
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many)

/** What the model is given, one fact per line (ADR 0053). Also the template, joined. */
export function factLines(f: BriefingFacts): string[] {
  const lines = [`The day: ${formatStudioDate(f.date)}.`]
  if (f.closed) lines.push('The studio is closed that day.')
  if (f.visits.length === 0) lines.push('No one is booked.')
  for (const v of f.visits) {
    lines.push(`${v.firstName} is booked at ${formatTime(v.startMinute)} for ${v.serviceName} (${v.durationMinutes} minutes).`)
  }
  if (f.pendingRequests > 0) {
    lines.push(
      `${f.pendingRequests} ${plural(f.pendingRequests, 'join request is', 'join requests are')} waiting for your decision.`,
    )
  }
  if (f.unpaid > 0) lines.push(`${f.unpaid} ${plural(f.unpaid, 'visit is', 'visits are')} still unpaid.`)
  return lines
}

/** The model's narration of the facts, or the template: the same facts in plain sentences. */
export function narrate(f: BriefingFacts, now: Date): Promise<Narration> {
  const lines = factLines(f)
  return writeBriefing(lines, lines.join(' '), now)
}

export type ClientNotes = { clientName: string; notes: string[] }

/** The narration, then each client's notes under her name, exactly as Yoyo wrote them. Code only. */
export function composeBriefing(narration: string, notes: ClientNotes[]): string {
  const sections = notes
    .filter((c) => c.notes.length > 0)
    .map((c) => `Your notes on ${c.clientName}:\n${c.notes.join('\n\n')}`)
  return [narration, ...sections].join('\n\n')
}

export type BuiltBriefing = {
  date: string
  /** The narration then the notes, as one text (kept for older readers). */
  body: string
  generatedAt: Date
  /** Which path wrote `narration`; the notes are always Yoyo's own. */
  source: SummarySource
  /** The model's or the template's text alone: the only part to label as AI (ADR 0004). */
  narration: string
  /** Her notes per client, verbatim; never model text. */
  notes: ClientNotes[]
  /** The first visit, for the push (ux-design §6.2); null when no one is booked. */
  visit: BriefingVisit | null
  /** How many notes the briefing carries. */
  noteCount: number
}

/**
 * Dates a briefing may be asked for: any past date (frozen, never written),
 * today, and up to the booking window ahead. Nothing can be booked beyond the
 * window, so a later date has no facts worth a row (ADR 0102).
 */
export function briefingDateAllowed(date: string, today: string, windowDays: number): boolean {
  return date <= addDays(today, windowDays)
}

async function notesFor(visits: BriefingVisitFact[]): Promise<ClientNotes[]> {
  if (visits.length === 0) return []
  const rows = await prisma.clientNote.findMany({
    where: { clientId: { in: [...new Set(visits.map((v) => v.clientId))] } },
    select: { clientId: true, body: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })
  const seen = new Set<string>()
  return visits
    .filter((v) => !seen.has(v.clientId) && seen.add(v.clientId))
    .map((v) => ({ clientName: v.firstName, notes: rows.filter((r) => r.clientId === v.clientId).map((r) => r.body) }))
}

const sameLines = (stored: Prisma.JsonValue | null, lines: string[]) =>
  stored !== null && JSON.stringify(stored) === JSON.stringify(lines)

const storedSource = (source: string | null): SummarySource => (source === 'ai' ? 'ai' : 'template')

/**
 * The briefing for `date`, stored in `Briefing` (ADR 0102).
 *
 * Today and later: facts are recomputed every time. The same fact lines as the
 * stored row reuse its narration (no model call); changed facts (a
 * cancellation, a payment) are narrated again, so the briefing never reports
 * a visit that is no longer coming. Two builds at once may both narrate; the
 * upsert keeps one, and both are true.
 *
 * A past date is frozen: its request and unpaid counts were "as of then", and
 * re-narrating with today's would rewrite it. The stored narration is returned
 * as it is; with no row, the template over the day itself (visits, closed)
 * without those counts. Never a model call or a write.
 *
 * Either way her notes are read and appended as they are now.
 */
export async function buildBriefing(date: string, now: Date): Promise<BuiltBriefing> {
  const today = todayInStudio(now, (await getSettings()).timezone)
  const facts = await briefingFacts(date, now)
  const [notes, existing] = await Promise.all([notesFor(facts.visits), prisma.briefing.findUnique({ where: { date } })])

  const first = facts.visits[0]
  const built = (narration: Narration, generatedAt: Date): BuiltBriefing => ({
    date,
    body: composeBriefing(narration.text, notes),
    generatedAt,
    source: narration.source,
    narration: narration.text,
    notes,
    visit: first ? { clientName: first.firstName, startMinute: first.startMinute, serviceName: first.serviceName } : null,
    noteCount: notes.reduce((n, c) => n + c.notes.length, 0),
  })

  if (date < today) {
    if (existing) {
      // A row from before `narration` existed has only its body to show.
      return built({ text: existing.narration ?? existing.body, source: storedSource(existing.source) }, existing.generatedAt)
    }
    const dayOnly = factLines({ ...facts, pendingRequests: 0, unpaid: 0 })
    return built({ text: dayOnly.join(' '), source: 'template' }, now)
  }

  const lines = factLines(facts)
  const reuse = existing !== null && existing.narration !== null && sameLines(existing.facts, lines)
  const narration: Narration = reuse
    ? { text: existing.narration!, source: storedSource(existing.source) }
    : await narrate(facts, now)

  const result = built(narration, now)
  if (reuse && existing.body === result.body) return { ...result, generatedAt: existing.generatedAt }

  const row = { date, body: result.body, facts: lines, narration: narration.text, source: narration.source, generatedAt: now }
  await prisma.briefing.upsert({ where: { date }, create: row, update: row })
  return result
}
