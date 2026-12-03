import { Prisma, type User } from '@prisma/client'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { getSettings } from '@/lib/settings'
import { admissionStage, isBlocked, nameTokens, phraseMatches, type Stage } from '@/lib/membership'
import { candidatesFor, findBlocked } from '@/lib/blocklist'
import { hit, JOIN_REQUEST_LIMIT } from '@/lib/rateLimit'
import { matchName } from '@/lib/nameMatch'
import { notify } from '@/lib/notify'
import { personName } from '@/lib/personName'
import { CONFIRMATION_SELECT, confirmationDto, confirmationState, type ConfirmationDto } from '@/lib/dto'
import { buildRequestCard } from '@/lib/requestCard'

// Door 2: the secret phrase and two members who know the requester (PRD §4.3,
// architecture §5.4, ADRs 0003, 0037, 0048, 0087).
//
// Nothing here may tell the caller whether the phrase was right, a name
// matched, the identity is blocked or the IP is over its limit. Every
// needs_door submission therefore makes the same queries in the same order
// and writes one request; only its status and the confirmations' memberIds
// differ. A wrong phrase, a block or the rate limit makes it FILTERED: no
// member is attached, nobody is asked, Yoyo never sees it, and the cron
// declines it at the same deadline as a real request. Member asks are sent
// after the response (route.ts, `after`), so a send's latency is not a tell.

const HOUR = 60 * 60 * 1000

export type JoinRequestBody = { phrase: string; name: string; knownMembers: [string, string] }

const text = (min: number) => z.string().trim().min(min).max(60)
const Body = z.object({
  phrase: text(1),
  // The requester's name is quoted in the member's text in the studio's
  // voice, so it gets the strict person-name rule (no links, digits or line
  // breaks). Refused names are the same missing_fields as any bad body.
  name: z.string().transform((s, ctx) => {
    const name = personName(s)
    if (name !== null) return name
    ctx.addIssue({ code: 'custom', message: 'not a person name' })
    return z.NEVER
  }),
  knownMembers: z.tuple([text(1), text(1)]),
})

export type ParsedJoinRequest =
  | { ok: true; body: JoinRequestBody }
  | { ok: false; error: 'missing_fields' | 'same_names' }

/** The only two errors the route may give: neither depends on the studio's data. */
export function parseJoinRequest(raw: unknown): ParsedJoinRequest {
  const parsed = Body.safeParse(raw)
  if (!parsed.success) return { ok: false, error: 'missing_fields' }
  const [a, b] = parsed.data.knownMembers
  if (nameTokens(a).join(' ') === nameTokens(b).join(' ')) return { ok: false, error: 'same_names' }
  return { ok: true, body: parsed.data }
}

export type MemberAsk = { confirmationId: string; memberId: string; requesterName: string }
export type SubmitResult = { stage: Stage; asks: MemberAsk[] }

type Requester = Pick<User, 'id' | 'status' | 'phone' | 'email' | 'phoneVerifiedAt' | 'termsVersion'>

// What each named person becomes on the request. Filtered: nobody is attached,
// so no member query can ever surface the request. Otherwise one row per
// distinct member (a member is asked once, @@unique([requestId, memberId]))
// and one per unmatched name; a tie is stored exactly like no candidate.
function confirmationRows(namedAs: string[], memberIds: (string | null)[], filtered: boolean, now: Date) {
  const seen = new Set<string>()
  const rows: { namedAs: string; memberId: string | null; createdAt: Date }[] = []
  namedAs.forEach((name, i) => {
    const memberId = filtered ? null : memberIds[i]
    if (memberId !== null) {
      if (seen.has(memberId)) return
      seen.add(memberId)
    }
    rows.push({ namedAs: name, memberId, createdAt: now })
  })
  return rows
}

function isRequesterTaken(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002'
}

/**
 * Stores the request and returns the member asks to send. A caller not at
 * needs_door (including one who already has a request: one per account, ever)
 * gets its stage back and nothing is written or counted.
 */
export async function submitJoinRequest(
  user: Requester,
  body: JoinRequestBody,
  now: Date,
  ip: string,
): Promise<SubmitResult> {
  const settings = await getSettings()
  const existing = await prisma.joinRequest.findUnique({ where: { requesterId: user.id }, select: { status: true } })
  const stage = admissionStage(user, existing, settings.termsVersion)
  if (stage !== 'needs_door') return { stage, asks: [] }

  const [rate, members, accounts] = await Promise.all([
    hit(JOIN_REQUEST_LIMIT.key(ip), JOIN_REQUEST_LIMIT.limit, JOIN_REQUEST_LIMIT.windowMs, now),
    // The owner and the App Review account are never asked to vouch.
    prisma.user.findMany({ where: { status: 'ACTIVE', role: 'CLIENT', isDemo: false }, select: { id: true, name: true } }),
    prisma.account.findMany({ where: { userId: user.id }, select: { provider: true, providerAccountId: true, email: true } }),
  ])

  // Every identity the person presents, as at sign-in (ADR 0039). Blocked
  // people are normally stopped before they get here; this is the backstop.
  const candidates = [
    ...candidatesFor({ phone: user.phone, emails: [user.email, ...accounts.map((a) => a.email)] }),
    ...accounts.flatMap((a) =>
      a.provider === 'apple' || a.provider === 'google' ? candidatesFor({ [a.provider]: a.providerAccountId }) : [],
    ),
  ]
  const blocked = isBlocked(candidates, await findBlocked(candidates))

  // Constant-time, and computed on every path.
  const phraseOk = phraseMatches(body.phrase, settings.secretPhrase)
  const filtered = !phraseOk || blocked || !rate.allowed

  // Matched on every path too, so the CPU work does not depend on the phrase.
  const memberIds = body.knownMembers.map((name) => {
    const m = matchName(name, members)
    return m.kind === 'match' ? m.id : null
  })

  try {
    const request = await prisma.joinRequest.create({
      data: {
        requesterId: user.id,
        status: filtered ? 'FILTERED' : 'CONFIRMING',
        nameGiven: body.name,
        phraseOk,
        createdAt: now,
        // Stored, so changing the setting never moves a live request (membership.requestStage).
        deadlineAt: new Date(now.getTime() + settings.requestTimeoutHours * HOUR),
        confirmations: { create: confirmationRows(body.knownMembers, memberIds, filtered, now) },
      },
      select: { id: true, confirmations: { select: { id: true, memberId: true } } },
    })
    const asks = request.confirmations.flatMap((c) =>
      c.memberId ? [{ confirmationId: c.id, memberId: c.memberId, requesterName: body.name }] : [],
    )
    return { stage: 'request_pending', asks }
  } catch (error) {
    // A double tap raced us to requesterId @unique: the other submission won.
    if (isRequesterTaken(error)) return { stage: 'request_pending', asks: [] }
    throw error
  }
}

/**
 * Asks each matched member whether they know the requester (ux §6.1). Sent
 * once per confirmation; a failure stays visible in the Notice ledger
 * (ADR 0075) and never stops the next ask.
 */
export async function sendMemberAsks(asks: MemberAsk[]): Promise<void> {
  for (const ask of asks) {
    try {
      await notify(ask.memberId, 'member_confirmation_ask', {
        key: `vouch-ask:${ask.confirmationId}`,
        data: { confirmationId: ask.confirmationId, requesterName: ask.requesterName },
      })
    } catch (error) {
      console.error('join request: member ask failed', ask.confirmationId, error)
    }
  }
}

// ---- Answering a vouch ask (S7.2, ux §4.3, ADR 0094) ---------------------------------
//
// Only the matched member may see or answer a confirmation: every query is
// scoped by memberId = caller, so another member's id is the same not_found
// as one that does not exist. An answer is final, and only counts while the
// request is CONFIRMING and before its deadline: after that the card is (or
// is about to be) built from what was said in time.

export type AnswerBody = { answer: 'YES' | 'NO'; note: string | null }

const Answer = z.object({
  answer: z.enum(['YES', 'NO']),
  // Only Yoyo reads it (ux §4.3). Blank means no note.
  note: z
    .string()
    .trim()
    .max(280)
    .nullish()
    .transform((n) => (n ? n : null)),
})

export function parseAnswer(raw: unknown): { ok: true; body: AnswerBody } | { ok: false } {
  const parsed = Answer.safeParse(raw)
  return parsed.success ? { ok: true, body: parsed.data } : { ok: false }
}

/** Where a confirmation still counts: its request is live and in time. */
const liveRequest = (now: Date) => ({ is: { status: 'CONFIRMING' as const, deadlineAt: { gt: now } } })

/** The caller's unanswered asks on live requests, oldest first. */
export async function listOpenAsks(memberId: string, now: Date) {
  return prisma.joinConfirmation.findMany({
    where: { memberId, answer: null, request: liveRequest(now) },
    select: CONFIRMATION_SELECT,
    orderBy: { createdAt: 'asc' },
  })
}

/** The caller's own confirmation, or null for anyone else's or a missing one. */
export async function findConfirmation(memberId: string, id: string) {
  return prisma.joinConfirmation.findFirst({ where: { id, memberId }, select: CONFIRMATION_SELECT })
}

export type AnswerResult =
  | { ok: true; requestId: string; confirmation: ConfirmationDto }
  | { ok: false; status: 404; error: 'not_found' }
  | { ok: false; status: 409; error: 'already_answered' | 'closed' }

type Refusal = Extract<AnswerResult, { ok: false }>

function refusal(row: Awaited<ReturnType<typeof findConfirmation>>, now: Date): Refusal {
  if (!row) return { ok: false, status: 404, error: 'not_found' }
  return confirmationState(row, now) === 'answered'
    ? { ok: false, status: 409, error: 'already_answered' }
    : { ok: false, status: 409, error: 'closed' }
}

/**
 * Records the caller's answer. The write is conditional on the row still
 * being unanswered and the request still live, so a double tap, the deadline
 * cron or a decision racing it cannot overwrite the first answer or slip a
 * late one in; whoever lost is told why from a fresh read.
 */
export async function answerConfirmation(
  memberId: string,
  id: string,
  body: AnswerBody,
  now: Date,
): Promise<AnswerResult> {
  const row = await findConfirmation(memberId, id)
  if (!row || confirmationState(row, now) !== 'open') return refusal(row, now)

  const { count } = await prisma.joinConfirmation.updateMany({
    where: { id, memberId, answer: null, request: liveRequest(now) },
    data: { answer: body.answer, note: body.note, respondedAt: now },
  })
  if (count === 0) return refusal(await findConfirmation(memberId, id), now)

  return { ok: true, requestId: row.request.id, confirmation: confirmationDto({ ...row, answer: body.answer }, now) }
}

/**
 * Hands the request to Yoyo once every matched member has answered. Names
 * that matched nobody (memberId null) have no one to answer and never hold it
 * up; a request with no matched member at all waits for its deadline (the
 * cron). The move is conditional on CONFIRMING, so the cron or the other
 * member's answer getting there first means no second card.
 *
 * The card is built only after the update, so it reads every answer that
 * counted (ADR 0070's invitedBy comes from the same rows). If the build throws,
 * the request stays WITH_OWNER with no notice and requestCard.buildMissingCards
 * finishes it (ADR 0094).
 */
export async function maybeHandToOwner(
  requestId: string,
  now: Date,
  buildCard: (requestId: string, now: Date) => Promise<unknown> = buildRequestCard,
): Promise<boolean> {
  const matched = await prisma.joinConfirmation.findMany({
    where: { requestId, memberId: { not: null } },
    select: { answer: true },
  })
  if (matched.length === 0 || matched.some((c) => c.answer === null)) return false

  const { count } = await prisma.joinRequest.updateMany({
    where: { id: requestId, status: 'CONFIRMING' },
    data: { status: 'WITH_OWNER' },
  })
  if (count === 0) return false
  await buildCard(requestId, now)
  return true
}
