import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db'
import { writeCardSummary, type SummarySource } from '@/lib/ai'
import { notifyOwner } from '@/lib/notify'
import { noticeKey } from '@/lib/notices'
import { nameDistance, nameTokens, requestWarnings, type RequestWarning } from '@/lib/membership'

// Yoyo's request card (architecture §5.4, ux §4.6, ADRs 0053, 0094). Code
// computes every fact and stores it in JoinRequest.facts; the model only
// writes `summary` over them, and the template renders the same facts when it
// can't. Only names, answers and members' own notes are read here: never a
// phone, an email, the address or Yoyo's notes, so none can reach the model.

/** A requester this close (in edits) to a removed or blocked person is flagged. */
const SIMILAR_NAME_EDITS = 2

export type PersonOutcome = 'yes' | 'no' | 'no_answer' | 'no_member'

export type CardMember = { id: string; name: string }

export type PersonFact = {
  namedAs: string
  member: CardMember | null
  outcome: PersonOutcome
  /** The member's own note to Yoyo, if she wrote one. */
  note: string | null
}

/** Stored in JoinRequest.facts. `version` lets a later shape be told apart. */
export type CardFacts = {
  version: 1
  requesterName: string
  people: PersonFact[]
  confirmedCount: number
  namedCount: number
  /** The earliest YES: who becomes invitedBy if Yoyo approves (ADR 0070). */
  confirmedBy: CardMember | null
  warnings: RequestWarning[]
  /** Removed or blocked people whose name is within 2 edits of the requester's. */
  similarNames: string[]
}

export type CardConfirmation = {
  /** The JoinConfirmation id: the tie-break between two YES answers in the same instant. */
  id: string
  namedAs: string
  member: { id: string; name: string | null } | null
  answer: 'YES' | 'NO' | null
  note: string | null
  respondedAt: Date | null
}

/**
 * What JoinRequest.facts holds: the facts, plus which path wrote `summary`
 * ('ai' or 'template'), stored in the same update so the owner UI can label
 * the AI text without guessing (ADR 0095).
 */
export type StoredFacts = CardFacts & { summarySource: SummarySource }

export type CardInput = {
  nameGiven: string
  deadlineAt: Date
  confirmations: CardConfirmation[]
  removedNames: (string | null)[]
  blockedNames: (string | null)[]
}

/**
 * ADR 0070's "first YES" order: earliest `respondedAt`, then the confirmation's
 * id. Two answers can land in the same millisecond, and the card's
 * `confirmedBy` and the approve's `invitedById` must name the same member, so
 * both sort with this and nothing else (#117). Unanswered rows sort last.
 */
export function byFirstAnswer(
  a: { id: string; respondedAt: Date | null },
  b: { id: string; respondedAt: Date | null },
): number {
  const at = a.respondedAt?.getTime() ?? Infinity
  const bt = b.respondedAt?.getTime() ?? Infinity
  if (at !== bt) return at < bt ? -1 : 1
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

function outcome(c: CardConfirmation): PersonOutcome {
  if (!c.member) return 'no_member'
  if (c.answer === 'YES') return 'yes'
  if (c.answer === 'NO') return 'no'
  return 'no_answer'
}

function similarNames(requesterName: string, names: (string | null)[]): string[] {
  const seen = new Set<string>()
  const similar: string[] = []
  for (const name of names) {
    const key = name ? nameTokens(name).join(' ') : ''
    if (!key || seen.has(key)) continue
    seen.add(key)
    if (nameDistance(requesterName, name!) <= SIMILAR_NAME_EDITS) similar.push(name!.trim())
  }
  return similar
}

export function computeFacts(input: CardInput, now: Date): CardFacts {
  const people = input.confirmations.map((c) => ({
    namedAs: c.namedAs,
    // Only the id and name: a member row may carry more, and facts are shown and narrated.
    member: c.member ? { id: c.member.id, name: c.member.name?.trim() || c.namedAs } : null,
    outcome: outcome(c),
    note: c.member ? c.note : null,
  }))

  const yeses = input.confirmations.filter((c) => c.member && c.answer === 'YES').sort(byFirstAnswer)
  const firstYes = yeses[0] ? people[input.confirmations.indexOf(yeses[0])].member : null

  return {
    version: 1,
    requesterName: input.nameGiven,
    people,
    confirmedCount: yeses.length,
    namedCount: people.length,
    confirmedBy: firstYes,
    warnings: requestWarnings({
      confirmations: input.confirmations.filter((c) => c.member),
      namedCount: input.confirmations.length,
      deadlineAt: input.deadlineAt,
      now,
    }),
    similarNames: similarNames(input.nameGiven, [...input.removedNames, ...input.blockedNames]),
  }
}

function who(p: PersonFact): string {
  if (!p.member) return `"${p.namedAs}"`
  return p.member.name === p.namedAs ? p.member.name : `${p.member.name} (named as "${p.namedAs}")`
}

const quoted = (names: string[]) => names.map((n) => `"${n}"`).join(', ')

/** The facts as the lines the model is handed, one per fact. */
export function factLines(facts: CardFacts): string[] {
  const lines = [`Requester: ${facts.requesterName}`]
  for (const p of facts.people) {
    const note = p.note ? ` "${p.note}"` : ''
    if (p.outcome === 'yes') lines.push(`${who(p)}: YES${note}`)
    else if (p.outcome === 'no') lines.push(`${who(p)}: NO${note}`)
    else if (p.outcome === 'no_answer') lines.push(`${who(p)}: no answer before the deadline`)
    else lines.push(`${who(p)}: no member found`)
  }
  lines.push(`${facts.confirmedCount} of ${facts.namedCount} named people confirmed`)
  if (facts.similarNames.length) {
    lines.push(`Name similar to a removed or blocked person: ${quoted(facts.similarNames)}`)
  }
  return lines
}

/** The summary when the model is not used: the same facts, plainly. */
export function templateSummary(facts: CardFacts): string {
  const parts = [`${facts.confirmedCount} of ${facts.namedCount} named people confirmed.`]
  for (const p of facts.people) {
    const name = p.member?.name
    const note = p.note ? ` ("${p.note}")` : ''
    if (p.outcome === 'yes') parts.push(`${name} said yes${note}.`)
    else if (p.outcome === 'no') parts.push(`${name} said no${note}.`)
    else if (p.outcome === 'no_answer') parts.push(`${name} did not answer before the deadline.`)
    else parts.push(`No member found for "${p.namedAs}".`)
  }
  if (facts.similarNames.length) {
    parts.push(`The name is similar to a removed or blocked person: ${quoted(facts.similarNames)}.`)
  }
  return parts.join(' ')
}

// Names and answers only (ADR 0010). Nothing about the requester but the name
// they gave, and no member field but id and name.
export const REQUEST_SELECT = {
  id: true,
  status: true,
  nameGiven: true,
  deadlineAt: true,
  ownerNotifiedAt: true,
  facts: true,
  summary: true,
  confirmations: {
    select: {
      id: true,
      namedAs: true,
      answer: true,
      note: true,
      respondedAt: true,
      member: { select: { id: true, name: true } },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  },
} satisfies Prisma.JoinRequestSelect

export function isCardFacts(value: unknown): value is CardFacts {
  return typeof value === 'object' && value !== null && (value as { version?: unknown }).version === 1
}

/**
 * `built`: the owner notice went out from this call. `notify_skipped`: the card
 * is finished (ownerNotifiedAt set) but this call sent nothing. `skipped`: this
 * call did nothing (not WITH_OWNER, already notified, or a racing builder
 * stored the card). `notify_failed`: left for the sweep.
 */
export type BuildResult = 'built' | 'notify_skipped' | 'skipped' | 'notify_failed'

/**
 * Builds and sends Yoyo's card for a WITH_OWNER request, once. Called after the
 * hand-over's status update (maybeHandToOwner, and the deadline cron), so the
 * facts read here include every answer that counted.
 *
 * Two steps, each safe to repeat: the card (facts and summary) is stored with
 * an update conditional on `summary` still being null, so a racing builder
 * writes nothing and sends nothing; then the owner is notified under
 * `request-card:<id>` and `ownerNotifiedAt` is set unless that notice failed.
 * Whatever is left undone, buildMissingCards finishes without a second model call.
 */
export async function buildRequestCard(requestId: string, now: Date): Promise<BuildResult> {
  const row = await prisma.joinRequest.findUnique({ where: { id: requestId }, select: REQUEST_SELECT })
  if (!row || row.status !== 'WITH_OWNER' || row.ownerNotifiedAt) return 'skipped'

  let facts: CardFacts
  if (row.summary === null) {
    const [removed, blocked] = await Promise.all([
      prisma.user.findMany({ where: { status: 'REMOVED' }, select: { name: true } }),
      prisma.blockedIdentity.findMany({ where: { name: { not: null } }, select: { name: true } }),
    ])
    facts = computeFacts(
      {
        nameGiven: row.nameGiven,
        deadlineAt: row.deadlineAt,
        confirmations: row.confirmations,
        removedNames: removed.map((u) => u.name),
        blockedNames: blocked.map((b) => b.name),
      },
      now,
    )
    const narration = await writeCardSummary(factLines(facts), templateSummary(facts), now)
    const stored: StoredFacts = { ...facts, summarySource: narration.source }
    const { count } = await prisma.joinRequest.updateMany({
      where: { id: requestId, status: 'WITH_OWNER', summary: null },
      data: { facts: stored as unknown as Prisma.InputJsonValue, summary: narration.text },
    })
    if (count === 0) return 'skipped'
  } else if (isCardFacts(row.facts)) {
    facts = row.facts
  } else {
    // A card stored before facts had a version: count from the rows themselves.
    facts = computeFacts({ ...row, removedNames: [], blockedNames: [] }, now)
  }

  const sent = await notifyOwner('owner_request_card', {
    key: noticeKey.requestCard(requestId),
    data: { requestId, requesterName: facts.requesterName, confirmed: facts.confirmedCount, asked: facts.namedCount },
  })
  // A failed notice owes a channel: leave the request for the sweep, which
  // re-sends only what is owed (ADR 0075) until the ledger's attempts run out
  // and notify answers `skipped`. Skipped (no device, no phone, claimed, out
  // of attempts) is final: the card is in her Requests list either way.
  if (sent.status === 'failed') return 'notify_failed'
  await prisma.joinRequest.updateMany({ where: { id: requestId, ownerNotifiedAt: null }, data: { ownerNotifiedAt: now } })
  // Nothing went out from this call (another builder's claim won, or no
  // channel): the cron must not count it as a send (ADR 0098).
  return sent.status === 'skipped' ? 'notify_skipped' : 'built'
}

/** How many cards the sweep finishes per run: a backlog drains over a few ticks, never in one long one. */
const SWEEP_LIMIT = 20

/**
 * Finishes every card the hand-over left undone (ADR 0094): WITH_OWNER with
 * `ownerNotifiedAt` null, because the build threw or timed out, the notice
 * failed, or the request was handed over while the card was still a stub.
 * For the cron (S11.2); one failure never stops the rest.
 */
export async function buildMissingCards(
  now: Date,
  build: (requestId: string, now: Date) => Promise<BuildResult> = buildRequestCard,
): Promise<{ built: number; failed: number }> {
  const pending = await prisma.joinRequest.findMany({
    where: { status: 'WITH_OWNER', ownerNotifiedAt: null },
    select: { id: true },
    orderBy: { createdAt: 'asc' },
    take: SWEEP_LIMIT,
  })
  let built = 0
  let failed = 0
  for (const { id } of pending) {
    try {
      const result = await build(id, now)
      if (result === 'built') built += 1
      else if (result === 'notify_failed') failed += 1
    } catch (error) {
      failed += 1
      console.error('request card: build failed', id, error)
    }
  }
  return { built, failed }
}
