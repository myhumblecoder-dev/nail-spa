// Yoyo's evening briefing (PRD §4.5, architecture §7, ux-design §6.4, ADRs
// 0102, 0111). Owner-only: built by the 19:00 job (jobs/eveningBriefing.ts)
// and by GET /api/v1/owner/briefing, never by a client route.
//
// Three steps, all code; there is no model (ADR 0111):
// 1. briefingFacts: computed from the day's visits, closed days, the request
//    queue and unpaid visits. First names, times, services, counts. Never a
//    phone, email, address or note.
// 2. briefingSummary: the facts as fixed sentences (factLines, joined).
// 3. composeBriefing: Yoyo's notes appended verbatim after the summary.

import { prisma } from '@/lib/db'
import { getSettings } from '@/lib/settings'
import { addDays, formatStudioDate, formatTime, todayInStudio, studioDateAndMinute } from '@/lib/studioTime'
import { owesPayment } from '@/lib/dto'
import { personName } from '@/lib/personName'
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

/** The first word of a name that passes personName, or "A client": nothing a client typed goes into the briefing unchecked. */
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

/**
 * The briefing's sentences, one per fact (ux-design §6.4). Stored on the
 * Briefing row, so a rebuild can tell whether the day changed.
 */
export function factLines(f: BriefingFacts): string[] {
  const day = formatStudioDate(f.date)
  const n = f.visits.length
  const lines = [n === 0 ? `${day}: no one is booked.` : `${day}: ${n} ${plural(n, 'visit', 'visits')}.`]
  for (const v of f.visits) {
    lines.push(`${v.firstName} at ${formatTime(v.startMinute)} — ${v.serviceName}, ${v.durationMinutes} minutes.`)
  }
  if (f.closed) lines.push('The studio is closed that day.')
  if (f.pendingRequests > 0) {
    lines.push(`${f.pendingRequests} ${plural(f.pendingRequests, 'join request is', 'join requests are')} waiting for you.`)
  }
  if (f.unpaid > 0) lines.push(`${f.unpaid} ${plural(f.unpaid, 'visit is', 'visits are')} still unpaid.`)
  return lines
}

/** The briefing before her notes: the only wording there is (ADR 0111), the same for the same facts. */
export function briefingSummary(f: BriefingFacts): string {
  return factLines(f).join(' ')
}

export type ClientNotes = { clientName: string; notes: string[] }

/** The summary, then each client's notes under her name, exactly as Yoyo wrote them. */
export function composeBriefing(summary: string, notes: ClientNotes[]): string {
  const sections = notes
    .filter((c) => c.notes.length > 0)
    .map((c) => `Your notes on ${c.clientName}:\n${c.notes.join('\n\n')}`)
  return [summary, ...sections].join('\n\n')
}

export type BuiltBriefing = {
  date: string
  /** The summary then the notes, as one text (kept for older readers). */
  body: string
  generatedAt: Date
  /** Always "template": there is no model (ADR 0111). Kept because the API returns it. */
  source: 'template'
  /** The summary alone, without the notes. Named for the API field the app reads. */
  narration: string
  /** Her notes per client, verbatim. */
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

const isLines = (stored: unknown): stored is string[] =>
  Array.isArray(stored) && stored.every((line) => typeof line === 'string')

/**
 * The briefing for `date`, stored in `Briefing` (ADR 0102).
 *
 * Today and later: facts are recomputed every time and the summary is the
 * template over them, so the briefing never reports a visit that is no longer
 * coming. The row is written only when its words or body change. A row the
 * model wrote before ADR 0111 is replaced, never shown.
 *
 * A past date is frozen: its request and unpaid counts were "as of then", and
 * rebuilding with today's would rewrite it. The stored summary is returned as
 * it is; if the model wrote it, the fact lines stored beside it (what was true
 * then) are shown instead. With no row, the template over the day itself
 * (visits, closed) without those counts. Never a write.
 *
 * Either way her notes are read and appended as they are now.
 */
export async function buildBriefing(date: string, now: Date): Promise<BuiltBriefing> {
  const today = todayInStudio(now, (await getSettings()).timezone)
  const facts = await briefingFacts(date, now)
  const [notes, existing] = await Promise.all([notesFor(facts.visits), prisma.briefing.findUnique({ where: { date } })])

  const first = facts.visits[0]
  const built = (summary: string, generatedAt: Date): BuiltBriefing => ({
    date,
    body: composeBriefing(summary, notes),
    generatedAt,
    source: 'template',
    narration: summary,
    notes,
    visit: first ? { clientName: first.firstName, startMinute: first.startMinute, serviceName: first.serviceName } : null,
    noteCount: notes.reduce((n, c) => n + c.notes.length, 0),
  })
  const dayOnly = () => briefingSummary({ ...facts, pendingRequests: 0, unpaid: 0 })

  if (date < today) {
    if (!existing) return built(dayOnly(), now)
    if (existing.source === 'ai') {
      return built(isLines(existing.facts) ? existing.facts.join(' ') : dayOnly(), existing.generatedAt)
    }
    // A row from before `narration` existed has only its body to show.
    return built(existing.narration ?? existing.body, existing.generatedAt)
  }

  const lines = factLines(facts)
  const result = built(lines.join(' '), now)
  const unchanged =
    existing !== null &&
    existing.source !== 'ai' &&
    existing.narration === result.narration &&
    existing.body === result.body
  if (unchanged) return { ...result, generatedAt: existing.generatedAt }

  const row = { date, body: result.body, facts: lines, narration: result.narration, source: result.source, generatedAt: now }
  await prisma.briefing.upsert({ where: { date }, create: row, update: row })
  return result
}
