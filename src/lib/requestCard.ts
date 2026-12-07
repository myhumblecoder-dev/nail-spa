import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db'
import { notifyOwner } from '@/lib/notify'
import { noticeKey } from '@/lib/notices'
import { nameDistance, nameTokens, requestWarnings, type RequestWarning } from '@/lib/membership'
import { cleanNote, stripHidden } from '@/lib/personName'

// Yoyo's request card (architecture §5.4, ux §4.6 and §6.4, ADRs 0094,
// 0111). Code computes every fact and stores it in JoinRequest.facts, and
// `summary` is a fixed template over those facts: there is no model. Only
// names, answers and members' own notes are read here: never a phone, an
// email, the address or Yoyo's notes.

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
 * What JoinRequest.facts holds. Cards stored before ADR 0111 also carry
 * `summarySource` ('ai' | 'template'); nothing reads it now, because the
 * summary shown is always rendered from the facts (ownerRequestDto).
 */
export type StoredFacts = CardFacts & { summarySource?: 'ai' | 'template' }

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

/** By code point, not locale: the same on every server, whatever its ICU data. */
const byCodePoint = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

function similarNames(requesterName: string, names: (string | null)[]): string[] {
  // The names come from unordered reads; sorting first fixes both which
  // spelling of a duplicate is kept and the order the card lists them in, so
  // the same people always give the same words (ADR 0111).
  const sorted = names.map((n) => n?.trim() ?? '').filter(Boolean).sort(byCodePoint)
  const seen = new Set<string>()
  const similar: string[] = []
  for (const name of sorted) {
    const key = nameTokens(name).join(' ')
    if (!key || seen.has(key)) continue
    seen.add(key)
    if (nameDistance(requesterName, name) <= SIMILAR_NAME_EDITS) similar.push(name)
  }
  return similar
}

export function computeFacts(input: CardInput, now: Date): CardFacts {
  const people = input.confirmations.map((c) => ({
    namedAs: c.namedAs,
    // Only the id and name: a member row may carry more, and facts are shown to Yoyo.
    member: c.member ? { id: c.member.id, name: c.member.name?.trim() || c.namedAs } : null,
    outcome: outcome(c),
    // The app shows this note as stored, so it is stored clean (#166 review).
    note: c.member ? cleanNote(c.note) : null,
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

const quoted = (names: string[]) => names.map((n) => `"${n}"`).join(', ')

/** "Kara Lee", "Kara Lee and Mia Chen", "A, B and C". */
function listed(names: string[]): string {
  return names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

/** Ends a sentence after a quote, unless the quoted words already end one ("Jen S." needs no second dot). */
const ended = (text: string) => (/[.!?]"$/.test(text) ? text : `${text}.`)

/**
 * A member's note on one line, without the hidden characters personName
 * refuses in names (issue #151); otherwise exactly as she wrote it.
 */
const oneLine = (note: string) => stripHidden(note).replace(/\s+/g, ' ').trim()

function said(name: string, answer: 'yes' | 'no', note: string | null): string {
  const words = note ? oneLine(note) : ''
  return words ? ended(`${name} said ${answer}: "${words}"`) : `${name} said ${answer}.`
}

/**
 * The card's summary: the facts in a few plain sentences (ux-design §6.4).
 * It is the only wording there is (ADR 0111), so the same facts always read
 * the same. It reads only CardFacts fields, so a card stored before ADR 0111,
 * with `summarySource` and the model's text beside it, renders the same way.
 */
export function templateSummary(facts: CardFacts): string {
  const { requesterName, namedCount, confirmedCount, people } = facts
  const confirmed =
    confirmedCount === 0 ? 'none' : confirmedCount === 2 && namedCount === 2 ? 'both' : String(confirmedCount)
  const parts = [`${requesterName} named ${namedCount} ${namedCount === 1 ? 'person' : 'people'}; ${confirmed} confirmed.`]

  const nameOf = (p: PersonFact) => p.member?.name ?? p.namedAs
  for (const p of people) {
    if (p.outcome === 'yes' || p.outcome === 'no') parts.push(said(nameOf(p), p.outcome, p.note))
  }
  // The card is handed over only when everyone answered or the deadline
  // passed, so silence here always means the deadline ran out.
  const silent = people.filter((p) => p.outcome === 'no_answer').map(nameOf)
  if (silent.length) parts.push(`${listed(silent)} didn't answer by the deadline.`)
  for (const p of people) {
    if (p.outcome === 'no_member') parts.push(ended(`No client matched "${p.namedAs}"`))
  }
  if (facts.similarNames.length) {
    parts.push(ended(`Similar to someone removed or blocked: ${quoted(facts.similarNames)}`))
  }
  return parts.join(' ')
}

// Names and answers only. Nothing about the requester but the name they gave,
// and no member field but id and name.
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
 * Whatever is left undone, buildMissingCards finishes from the stored facts.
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
    // `summary` is also the "card stored" mark this conditional update keys on.
    const { count } = await prisma.joinRequest.updateMany({
      where: { id: requestId, status: 'WITH_OWNER', summary: null },
      data: { facts: facts as unknown as Prisma.InputJsonValue, summary: templateSummary(facts) },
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
