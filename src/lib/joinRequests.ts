import { Prisma, type User } from '@prisma/client'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { getSettings } from '@/lib/settings'
import {
  admissionStage,
  canWithdrawRequest,
  DECIDABLE_STATUSES,
  isBlocked,
  isDecidable,
  JOIN_REQUEST_CAP,
  nameTokens,
  PENDING_REQUEST_STATUSES,
  phraseMatches,
  REQUEST_DEPTH,
  type RequestStatus,
  type Stage,
} from '@/lib/membership'
import { candidatesFor, findBlocked } from '@/lib/blocklist'
import { hit, JOIN_REQUEST_LIMIT } from '@/lib/rateLimit'
import { matchName } from '@/lib/nameMatch'
import { notify } from '@/lib/notify'
import { personName } from '@/lib/personName'
import { lockLiveUser, lockLiveUserForWrite } from '@/lib/liveUser'
import {
  CONFIRMATION_SELECT,
  confirmationDto,
  confirmationState,
  OWNER_REQUEST_SELECT,
  ownerRequestCardDto,
  ownerRequestDto,
  type ConfirmationDto,
  type OwnerRequestCardDto,
  type OwnerRequestDto,
  type OwnerRequestRow,
} from '@/lib/dto'
import {
  buildMissingCards,
  buildRequestCard,
  byFirstAnswer,
  computeFacts,
  isCardFacts,
  type BuildResult,
  type CardFacts,
} from '@/lib/requestCard'
import { emptyTally, noticeKey, owedKeys, tally, type NoticeTally } from '@/lib/notices'

// Door 2: the secret phrase and two members who know the requester (PRD §4.3,
// architecture §5.4, ADRs 0003, 0037, 0048, 0087, 0119).
//
// Nothing here may tell the caller whether the phrase was right, a name
// matched, the identity is blocked or the IP is over its limit. Every
// needs_door submission therefore makes the same queries in the same order
// and writes one request; only its status and the confirmations' memberIds
// differ. A wrong phrase, a block, the rate limit or a request past the
// account's cap (JOIN_REQUEST_CAP, ADR 0119) makes it FILTERED: no
// member is attached, nobody is asked, Yoyo never sees it, and the cron
// declines it at the same deadline as a real request. Member asks are sent
// after the response (route.ts, `after`), so a send's latency is not a tell.

const HOUR = 60 * 60 * 1000

export type JoinRequestBody = { phrase: string; name: string; knownMembers: [string, string] }

const text = (min: number) => z.string().trim().min(min).max(60)
const Body = z.object({
  phrase: text(1),
  // The requester's name is quoted in the member's push in the studio's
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
/** `needsName`: at needs_door with no name yet; nothing was written or counted. */
export type SubmitResult = { stage: Stage; asks: MemberAsk[]; needsName?: true }

type Requester = Pick<User, 'id' | 'status' | 'name' | 'email' | 'termsVersion'>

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
 * needs_door (including one who already has a request: one at a time) gets
 * its stage back and nothing is written or counted. Each stored request is
 * counted on the account (`joinRequestCount`), and one past JOIN_REQUEST_CAP
 * is FILTERED like a wrong phrase (ADR 0119).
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
  // A request is a way in, so it needs a name like the others (review of
  // #147). It depends only on the caller's own row, so it reveals nothing.
  // Only a row that accepted terms before terms/accept needed a name gets here.
  if (!user.name) return { stage, asks: [], needsName: true }

  const [rate, members, accounts] = await Promise.all([
    hit(JOIN_REQUEST_LIMIT.key(ip), JOIN_REQUEST_LIMIT.limit, JOIN_REQUEST_LIMIT.windowMs, now),
    // The owner and the App Review account are never asked to vouch.
    prisma.user.findMany({ where: { status: 'ACTIVE', role: 'CLIENT', isDemo: false }, select: { id: true, name: true } }),
    prisma.account.findMany({ where: { userId: user.id }, select: { provider: true, providerAccountId: true, email: true } }),
  ])

  // Every identity the person presents, as at sign-in (ADR 0039): the Apple
  // sub and the emails, never a phone (ADR 0110). Blocked people are normally
  // stopped before they get here; this is the backstop.
  const candidates = [
    ...candidatesFor({ emails: [user.email, ...accounts.map((a) => a.email)] }),
    ...accounts.flatMap((a) => (a.provider === 'apple' ? candidatesFor({ apple: a.providerAccountId }) : [])),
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
    // A deleted requester (a deletion that committed while this ran) stores
    // nothing: their request would outlive the wipe (lockLiveUserForWrite).
    // The count is in the same transaction, so a double tap that loses on
    // requesterId rolls its count back with it.
    const request = await prisma.$transaction(async (tx) => {
      if (!(await lockLiveUserForWrite(tx, user.id))) return null
      const { joinRequestCount } = await tx.user.update({
        where: { id: user.id },
        data: { joinRequestCount: { increment: 1 } },
        select: { joinRequestCount: true },
      })
      // Past the cap: stored and answered like any other, so the cap is no tell.
      const asFiltered = filtered || joinRequestCount > JOIN_REQUEST_CAP
      return tx.joinRequest.create({
        data: {
          requesterId: user.id,
          status: asFiltered ? 'FILTERED' : 'CONFIRMING',
          nameGiven: body.name,
          phraseOk,
          createdAt: now,
          // Stored, so changing the setting never moves a live request (membership.requestStage).
          deadlineAt: new Date(now.getTime() + settings.requestTimeoutHours * HOUR),
          confirmations: { create: confirmationRows(body.knownMembers, memberIds, asFiltered, now) },
        },
        select: { id: true, confirmations: { select: { id: true, memberId: true } } },
      })
    })
    if (!request) return { stage: 'removed', asks: [] }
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

// ---- Withdrawing a pending request (ADR 0119) ------------------------------------------
//
// A requester who named the wrong people can take the request back and send a
// corrected one. Every pending status (CONFIRMING, WITH_OWNER, FILTERED) is
// withdrawn by the same queries with the same answer, so a withdraw says
// nothing about the phrase (ADR 0037). Deleting the row cascades its
// confirmations: a member's open ask disappears from her list and its push
// opens the existing not_found, and Yoyo's card, if she had one, is gone the
// same way (its push route answers 404, as for a request an invite admitted).

export type WithdrawResult =
  | { ok: true; stage: 'needs_door' }
  | { ok: false; status: 409; error: 'request_limit'; message: string }
  | { ok: false; status: 409; error: 'not_pending'; stage: Stage; message: string }
  | { ok: false; status: 401; error: 'signed_out' }

const REQUEST_LIMIT: WithdrawResult = {
  ok: false,
  status: 409,
  error: 'request_limit',
  message: "You've sent as many requests as you can. This one stays with the studio.",
}

const notPending = (stage: Stage): WithdrawResult => ({
  ok: false,
  status: 409,
  error: 'not_pending',
  stage,
  message: "There's no request to take back.",
})

/**
 * Deletes the caller's pending request, under the user row's write lock so a
 * resend, a double tap or an account deletion serialise with it. Refused at
 * the cap (`request_limit`), and at any stage but request_pending
 * (`not_pending`: a decline is final). Nothing left to withdraw (a double
 * tap) is the same success. A decision that lands first wins: the delete is
 * conditional on a pending status, and the answer then says where they are.
 */
export async function withdrawJoinRequest(userId: string): Promise<WithdrawResult> {
  const settings = await getSettings()
  return prisma.$transaction(async (tx) => {
    if (!(await lockLiveUserForWrite(tx, userId))) return { ok: false, status: 401, error: 'signed_out' } as const
    const user = await tx.user.findUnique({
      where: { id: userId },
      select: { status: true, termsVersion: true, joinRequestCount: true, joinRequest: { select: { status: true } } },
    })
    if (!user) return { ok: false, status: 401, error: 'signed_out' } as const

    const stage = admissionStage(user, user.joinRequest, settings.termsVersion)
    if (stage === 'needs_door') return { ok: true, stage }
    if (stage !== 'request_pending') return notPending(stage)
    if (!canWithdrawRequest(stage, user.joinRequestCount)) return REQUEST_LIMIT

    const { count } = await tx.joinRequest.deleteMany({
      where: { requesterId: userId, status: { in: [...PENDING_REQUEST_STATUSES] } },
    })
    if (count === 0) {
      // Decided (or declined at its deadline) since it was read.
      const fresh = await tx.joinRequest.findUnique({ where: { requesterId: userId }, select: { status: true } })
      return notPending(admissionStage(user, fresh, settings.termsVersion))
    }
    // A request sent before the count existed: count it, so the cap holds.
    await tx.user.updateMany({ where: { id: userId, joinRequestCount: 0 }, data: { joinRequestCount: 1 } })
    return { ok: true, stage: 'needs_door' }
  })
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
        key: noticeKey.vouchAsk(ask.confirmationId),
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

  // Under a share lock on the member: an answer racing their account
  // deletion must not leave a note the deletion already cleared.
  const count = await prisma.$transaction(async (tx) => {
    if (!(await lockLiveUser(tx, memberId))) return null
    const { count } = await tx.joinConfirmation.updateMany({
      where: { id, memberId, answer: null, request: liveRequest(now) },
      data: { answer: body.answer, note: body.note, respondedAt: now },
    })
    return count
  })
  if (count === null) return refusal(null, now)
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

// ---- Yoyo's requests and decisions (S7.4, ux §4.6, ADRs 0003, 0070, 0097) ------------
//
// Only Yoyo decides: a request WITH_OWNER, or one still CONFIRMING (ADR 0119:
// she need not wait out the deadline). FILTERED requests never reach her
// (ADR 0003, 0037): not in a list, a count, a detail or a decision, and the
// cron's FILTERED → DECLINED leaves decidedAt null, which is what keeps those
// out of her Decided list too. decidedAt is set by her decision and nothing else.

const DAY = 24 * HOUR
/** The Decided list looks back this far (ux §4.6). */
export const DECIDED_DAYS = 30

/** Every request Yoyo may see. */
export const OWNER_VISIBLE = {
  OR: [
    { status: { in: ['CONFIRMING', 'WITH_OWNER'] } },
    { status: { in: ['APPROVED', 'DECLINED'] }, decidedAt: { not: null } },
  ],
} satisfies Prisma.JoinRequestWhereInput

export type OwnerListStatus = 'with_owner' | 'decided' | 'confirming'

/** `?status=`; absent means the queue waiting on Yoyo. Anything else is null (400). */
export function parseListStatus(raw: string | null): OwnerListStatus | null {
  if (raw === null) return 'with_owner'
  return raw === 'with_owner' || raw === 'decided' || raw === 'confirming' ? raw : null
}

type ListQuery = { where: Prisma.JoinRequestWhereInput; orderBy: Prisma.JoinRequestOrderByWithRelationInput[] }

function listQuery(status: OwnerListStatus, now: Date): ListQuery {
  switch (status) {
    case 'with_owner':
      return { where: { status: 'WITH_OWNER' }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }
    case 'confirming':
      return { where: { status: 'CONFIRMING' }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }
    case 'decided':
      return {
        where: {
          status: { in: ['APPROVED', 'DECLINED'] },
          // gte also excludes null: a FILTERED request declined by the cron.
          decidedAt: { gte: new Date(now.getTime() - DECIDED_DAYS * DAY) },
        },
        orderBy: [{ decidedAt: 'desc' }, { id: 'asc' }],
      }
  }
}

/**
 * The card's facts: as stored when it was built (what Yoyo was sent), or, for
 * a request still CONFIRMING (or a card whose build has not finished), from
 * its rows as they stand, by the same code.
 */
async function factsFor(rows: OwnerRequestRow[], now: Date): Promise<Map<string, CardFacts>> {
  const facts = new Map<string, CardFacts>()
  const live = rows.filter((r) => !isCardFacts(r.facts))
  let names: { removed: (string | null)[]; blocked: (string | null)[] } = { removed: [], blocked: [] }
  if (live.length) {
    const [removed, blocked] = await Promise.all([
      prisma.user.findMany({ where: { status: 'REMOVED' }, select: { name: true } }),
      prisma.blockedIdentity.findMany({ where: { name: { not: null } }, select: { name: true } }),
    ])
    names = { removed: removed.map((u) => u.name), blocked: blocked.map((b) => b.name) }
  }
  for (const row of rows) {
    facts.set(
      row.id,
      isCardFacts(row.facts)
        ? row.facts
        : computeFacts(
            {
              nameGiven: row.nameGiven,
              deadlineAt: row.deadlineAt,
              confirmations: row.confirmations,
              removedNames: names.removed,
              blockedNames: names.blocked,
            },
            now,
          ),
    )
  }
  return facts
}

export async function listOwnerRequests(status: OwnerListStatus, now: Date): Promise<OwnerRequestCardDto[]> {
  const rows = await prisma.joinRequest.findMany({ ...listQuery(status, now), select: OWNER_REQUEST_SELECT })
  const facts = await factsFor(rows, now)
  return rows.map((row) => ownerRequestCardDto(row, facts.get(row.id)!))
}

/** One card, or null when it does not exist or Yoyo may not see it (FILTERED). */
export async function getOwnerRequest(id: string, now: Date): Promise<OwnerRequestDto | null> {
  const row = await prisma.joinRequest.findFirst({ where: { id, ...OWNER_VISIBLE }, select: OWNER_REQUEST_SELECT })
  if (!row) return null
  const facts = await factsFor([row], now)
  return ownerRequestDto(row, facts.get(row.id)!)
}

export type Decision = 'approve' | 'decline'

// Strict: decline takes no `block` option (ux §4.6), and nor does anything else.
const DecisionBody = z.object({ decision: z.enum(['approve', 'decline']) }).strict()

export function parseDecision(raw: unknown): { ok: true; decision: Decision } | { ok: false } {
  const parsed = DecisionBody.safeParse(raw)
  return parsed.success ? { ok: true, decision: parsed.data.decision } : { ok: false }
}

type Answered = { id: string; memberId: string | null; answer: 'YES' | 'NO' | null; respondedAt: Date | null }

/**
 * Who an approved requester hangs under in the tree (ADR 0070): the member
 * whose YES came first, by the same order as the card's `confirmedBy`
 * (byFirstAnswer: respondedAt, then id), or null with no YES. A confirmer who
 * has since been removed or deleted her account still counts: deletion leaves
 * a tombstone row, so her memberId stays and she remains the inviter, as she
 * would for anyone she invited. Only a YES with no member (a name that matched
 * nobody, or a row hard-deleted under SetNull) is skipped.
 */
export function firstYes(confirmations: Answered[]): string | null {
  const yeses = confirmations.filter((c) => c.answer === 'YES' && c.memberId !== null).sort(byFirstAnswer)
  return yeses[0]?.memberId ?? null
}

export type DecisionRefusal =
  | { ok: false; status: 404; error: 'not_found'; message: string }
  | { ok: false; status: 409; error: 'already_decided' | 'requester_unavailable'; message: string }

export type DecisionResult = { ok: true; request: OwnerRequestDto } | DecisionRefusal

const NOT_FOUND: DecisionRefusal = { ok: false, status: 404, error: 'not_found', message: "We couldn't find that request." }
const ALREADY_DECIDED: DecisionRefusal = {
  ok: false,
  status: 409,
  error: 'already_decided',
  message: 'That request has already been decided.',
}
const REQUESTER_UNAVAILABLE: DecisionRefusal = {
  ok: false,
  status: 409,
  error: 'requester_unavailable',
  message: "This person can't join through this request any more.",
}

/** Why a request cannot be decided, or null when it can (CONFIRMING or WITH_OWNER). */
function refusalFor(row: { status: RequestStatus; decidedAt: Date | null } | null): DecisionRefusal | null {
  if (!row) return NOT_FOUND
  if (isDecidable(row.status)) return null
  switch (row.status) {
    case 'APPROVED':
    case 'DECLINED':
      // Declined with no decidedAt: a FILTERED request the deadline declined. Not hers to see.
      return row.decidedAt ? ALREADY_DECIDED : NOT_FOUND
    default:
      return NOT_FOUND
  }
}

const DECISION_HEAD = {
  status: true,
  decidedAt: true,
  requesterId: true,
  // Read in first-YES order so the rows come back the same every time;
  // firstYes still sorts them itself, so the choice never rests on collation.
  confirmations: {
    select: { id: true, memberId: true, answer: true, respondedAt: true },
    orderBy: [{ respondedAt: 'asc' }, { id: 'asc' }],
  },
} satisfies Prisma.JoinRequestSelect

/** Thrown inside the approve transaction so nothing it wrote survives. */
class NotDecided extends Error {
  constructor(readonly requesterUnavailable: boolean) {
    super('not decided')
  }
}

/**
 * Yoyo's decision (ADRs 0003, 0070, 0090, 0097, 0119). From WITH_OWNER, or
 * early from CONFIRMING, by a conditional update, so a double tap or two
 * devices give one decision and one notice.
 *
 * An early decision ends the confirming stage for good: members' open asks
 * stop counting (they are live only while CONFIRMING, so an answer is
 * `closed`, the list drops them and the cron resends none), the hand-over and
 * the deadline cron move only CONFIRMING requests, and the card is built only
 * for WITH_OWNER, so nothing later cards Yoyo, declines or notifies about it.
 * Its facts stay computed from the rows, and its summary null: the template's
 * "didn't answer by the deadline" would not be true.
 *
 * Approve is one transaction that admits the requester only while they are
 * still PENDING, then moves the request (CONFIRMING or WITH_OWNER) →
 * APPROVED; if either touches no row, both roll back. The user row is written first, the same
 * order as an invite redeem (user, then request), so the two serialise on the
 * user row instead of deadlocking. An invite that admitted the requester first
 * has deleted the request (ADR 0090): the approve then finds nothing and
 * changes nobody's place in the tree. `invitedById` is read from the answers
 * themselves, not the stored card, which can miss an answer that committed as
 * the card was built (ADR 0095).
 *
 * The notice goes after the commit, under `request-approved:<id>` /
 * `request-declined:<id>`; a failure stays in the Notice ledger (ADR 0075).
 */
export async function decideRequest(id: string, decision: Decision, now: Date): Promise<DecisionResult> {
  const head = await prisma.joinRequest.findUnique({ where: { id }, select: DECISION_HEAD })
  const refused = refusalFor(head)
  if (refused || !head) return refused ?? NOT_FOUND

  let notifyRequester = true
  if (decision === 'approve') {
    try {
      await prisma.$transaction(async (tx) => {
        const admitted = await tx.user.updateMany({
          where: { id: head.requesterId, status: 'PENDING' },
          data: {
            status: 'ACTIVE',
            depth: REQUEST_DEPTH,
            joinedVia: 'REQUEST',
            invitedById: firstYes(head.confirmations),
            admittedAt: now,
          },
        })
        if (admitted.count === 0) throw new NotDecided(true)
        const decided = await tx.joinRequest.updateMany({
          where: { id, status: { in: [...DECIDABLE_STATUSES] } },
          data: { status: 'APPROVED', decidedAt: now },
        })
        if (decided.count === 0) throw new NotDecided(false)
      })
    } catch (error) {
      if (!(error instanceof NotDecided)) throw error
      // Tell her why from a fresh read: decided meanwhile, or deleted by an invite.
      const fresh = await prisma.joinRequest.findUnique({ where: { id }, select: DECISION_HEAD })
      return refusalFor(fresh) ?? (error.requesterUnavailable ? REQUESTER_UNAVAILABLE : ALREADY_DECIDED)
    }
  } else {
    const { count } = await prisma.joinRequest.updateMany({
      where: { id, status: { in: [...DECIDABLE_STATUSES] } },
      data: { status: 'DECLINED', decidedAt: now },
    })
    if (count === 0) {
      const fresh = await prisma.joinRequest.findUnique({ where: { id }, select: DECISION_HEAD })
      return refusalFor(fresh) ?? ALREADY_DECIDED
    }
    // "Not taking new clients" is only true for someone still outside.
    const requester = await prisma.user.findUnique({ where: { id: head.requesterId }, select: { status: true } })
    notifyRequester = requester?.status === 'PENDING'
  }

  if (notifyRequester) {
    try {
      if (decision === 'approve') {
        await notify(head.requesterId, 'request_approved', { key: noticeKey.requestApproved(id), data: {} })
      } else {
        await notify(head.requesterId, 'request_declined', { key: noticeKey.requestDeclined(id), data: {} })
      }
    } catch (error) {
      console.error('request decision: notice failed', id, error)
    }
  }

  const request = await getOwnerRequest(id, now)
  if (!request) return NOT_FOUND
  return { ok: true, request }
}

// ---- The cron's request deadlines (S11.2, architecture §6.2, ADRs 0094, 0095, 0097, 0098) --
//
// Every step is a conditional update or a keyed send, so two ticks, one after
// the other or at once, move each request once and send each notice once; the
// tick that loses a race counts it `skipped`. Nothing here decides admission:
// a lapsed request goes to Yoyo or, if FILTERED, ends exactly as a decline.

/** Requests moved per step per tick: a backlog drains over a few ticks, never in one long one. */
const DEADLINE_BATCH = 50
/** Cron declines whose notice is still retried; ample for 3 attempts on a daily-only schedule. */
const DECLINE_RETRY_MS = 7 * DAY
/** Open asks re-checked per tick. */
const ASK_BATCH = 100

async function send(t: NoticeTally, what: string, id: string, sendIt: () => Promise<{ status: keyof NoticeTally }>) {
  try {
    tally(t, await sendIt())
  } catch (error) {
    t.failed += 1
    console.error(`cron: ${what} failed`, id, error)
  }
}

const declineNotice = (requesterId: string, requestId: string) =>
  // Its job resends it while owed, so the tick's sweep leaves it alone (ADR 0117).
  notify(requesterId, 'request_declined', { key: noticeKey.requestDeclined(requestId), data: {}, tickRetry: false })

/**
 * The `requestDeadlines` job:
 * 1. re-sends a cron decline's notice still owed (failed with attempts left, or
 *    never claimed because a tick died between the decline and the send);
 * 2. hands over a CONFIRMING request whose matched members have all answered,
 *    when the answer's `after()` hand-over was lost (ADR 0094);
 * 3. moves CONFIRMING past `deadlineAt` to WITH_OWNER, whoever did or did not
 *    answer: no matched member, a lost hand-over, a member since removed;
 * 4. declines FILTERED past `deadlineAt`, leaving `decidedAt` null (ADR 0097),
 *    and sends the neutral decline notice to a requester still PENDING;
 * 5. builds and sends every card still owed (`buildMissingCards`, ADR 0095),
 *    including the ones moved in 2 and 3.
 * Step 1 runs before 4 so a notice sent this tick is not counted twice.
 */
export async function runRequestDeadlines(
  now: Date,
  build: (requestId: string, now: Date) => Promise<BuildResult> = buildRequestCard,
): Promise<NoticeTally> {
  const t = emptyTally()

  // 1. Only the cron's declines: Yoyo's (decidedAt set) are inline sends, tried once.
  const declined = await prisma.joinRequest.findMany({
    where: {
      status: 'DECLINED',
      decidedAt: null,
      deadlineAt: { gt: new Date(now.getTime() - DECLINE_RETRY_MS), lte: now },
      requester: { status: 'PENDING' },
    },
    select: { id: true, requesterId: true },
    orderBy: { deadlineAt: 'asc' },
  })
  const owed = await owedKeys(declined.map((r) => noticeKey.requestDeclined(r.id)))
  for (const r of declined) {
    if (!owed.has(noticeKey.requestDeclined(r.id))) t.skipped += 1
    else await send(t, 'decline notice', r.id, () => declineNotice(r.requesterId, r.id))
  }

  // 2. Fully answered, but still CONFIRMING. createdAt ≤ now keeps a request
  // from after `now` (the dev clock moved back) out of it.
  const answered = await prisma.joinRequest.findMany({
    where: {
      status: 'CONFIRMING',
      deadlineAt: { gt: now },
      createdAt: { lte: now },
      confirmations: {
        some: { memberId: { not: null } },
        none: { memberId: { not: null }, answer: null },
      },
    },
    select: { id: true },
    orderBy: { createdAt: 'asc' },
    take: DEADLINE_BATCH,
  })
  // The card is left to step 5, so it is built once, by one path.
  for (const r of answered) await maybeHandToOwner(r.id, now, async () => undefined)

  // 3. Past the deadline: to Yoyo with whatever was said in time.
  const lapsed = await prisma.joinRequest.findMany({
    where: { status: 'CONFIRMING', deadlineAt: { lte: now } },
    select: { id: true },
    orderBy: { deadlineAt: 'asc' },
    take: DEADLINE_BATCH,
  })
  for (const r of lapsed) {
    const { count } = await prisma.joinRequest.updateMany({
      where: { id: r.id, status: 'CONFIRMING', deadlineAt: { lte: now } },
      data: { status: 'WITH_OWNER' },
    })
    if (count === 0) t.skipped += 1
  }

  // 4. FILTERED ends as a decline on the same clock (ADR 0037), but not as
  // Yoyo's decision: decidedAt stays null, which keeps it out of her lists.
  const filtered = await prisma.joinRequest.findMany({
    where: { status: 'FILTERED', deadlineAt: { lte: now } },
    select: { id: true, requesterId: true, requester: { select: { status: true } } },
    orderBy: { deadlineAt: 'asc' },
    take: DEADLINE_BATCH,
  })
  for (const r of filtered) {
    const { count } = await prisma.joinRequest.updateMany({
      where: { id: r.id, status: 'FILTERED', deadlineAt: { lte: now } },
      data: { status: 'DECLINED' },
    })
    // "Not taking new clients" is only true for someone still outside (ADR 0097).
    if (count === 0 || r.requester.status !== 'PENDING') t.skipped += 1
    else await send(t, 'decline notice', r.id, () => declineNotice(r.requesterId, r.id))
  }

  // 5. Every card still owed, this tick's and any earlier build that failed.
  const cards = await buildMissingCards(now, async (id, at) => {
    const result = await build(id, at)
    // notify_skipped: the card is finished but another run (or no channel) sent it.
    if (result === 'skipped' || result === 'notify_skipped') t.skipped += 1
    return result
  })
  t.sent += cards.built
  t.failed += cards.failed
  return t
}

/**
 * The `vouchAsks` job: sends any ask still owed on a live request (S7.1
 * review): the submit's `after()` can be lost with its instance, and a failed
 * ask is retried here while it has attempts left. Same key as the inline send,
 * so a member is asked once whichever gets there first. Only ACTIVE members:
 * one removed since the request is never asked.
 */
export async function resendMemberAsks(now: Date): Promise<NoticeTally> {
  const t = emptyTally()
  // Most open asks were sent long ago, so the batch limit applies to the asks
  // still owed: page past the settled ones, or a run of old sent asks would
  // starve a newer owed one for ever. Open asks are bounded by live requests.
  let attempted = 0
  let cursor: string | null = null
  while (attempted < ASK_BATCH) {
    const page: { id: string; memberId: string | null; request: { nameGiven: string } }[] =
      await prisma.joinConfirmation.findMany({
        where: {
          answer: null,
          memberId: { not: null },
          createdAt: { lte: now },
          member: { status: 'ACTIVE' },
          request: liveRequest(now),
        },
        select: { id: true, memberId: true, request: { select: { nameGiven: true } } },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: ASK_BATCH,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      })
    const owed = await owedKeys(page.map((c) => noticeKey.vouchAsk(c.id)))
    for (const c of page) {
      if (!owed.has(noticeKey.vouchAsk(c.id))) {
        t.skipped += 1
        continue
      }
      if (attempted >= ASK_BATCH) break
      attempted += 1
      await send(t, 'vouch ask', c.id, () =>
        notify(c.memberId!, 'member_confirmation_ask', {
          key: noticeKey.vouchAsk(c.id),
          data: { confirmationId: c.id, requesterName: c.request.nameGiven },
        }),
      )
    }
    if (page.length < ASK_BATCH) break
    cursor = page[page.length - 1].id
  }
  return t
}
