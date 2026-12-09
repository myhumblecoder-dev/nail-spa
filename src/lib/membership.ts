import { createHash, timingSafeEqual } from 'node:crypto'

export type MemberStatus = 'PENDING' | 'ACTIVE' | 'REMOVED' | 'DELETED'

// Owner is depth 0; the PRD caps the tree at two levels below her.
export const OWNER_DEPTH = 0
export const MAX_DEPTH = 2
// Phrase requesters were vouched for by confirmation, not invited, so they join at depth 2
// and never get invite rights (their invitedById is the first member who confirmed; ADR 0070).
export const REQUEST_DEPTH = 2

export function canInvite(member: { status: MemberStatus; depth: number }): boolean {
  return member.status === 'ACTIVE' && member.depth < MAX_DEPTH
}

export function inviteeDepth(inviterDepth: number): number {
  const depth = inviterDepth + 1
  if (depth > MAX_DEPTH) throw new Error(`Invitee depth ${depth} exceeds MAX_DEPTH`)
  return depth
}

function normalizePhrase(s: string): string {
  return s.trim().replace(/\s+/g, ' ').toLowerCase()
}

function digest(s: string): Buffer {
  return createHash('sha256').update(s, 'utf8').digest()
}

export function phraseMatches(input: string, phrase: string): boolean {
  const want = normalizePhrase(phrase)
  // An unset phrase must never open the door to an empty guess.
  if (want === '') return false
  // Hashing first gives equal-length buffers, so neither content nor length leaks through timing.
  return timingSafeEqual(digest(normalizePhrase(input)), digest(want))
}

// The one stage both clients render (architecture §2.5, ADR 0032). Clients
// never derive it from raw fields.
export type Stage =
  | 'needs_terms'
  | 'needs_door'
  | 'request_pending'
  | 'request_declined'
  | 'active'
  | 'removed'

export type RequestStatus = 'CONFIRMING' | 'WITH_OWNER' | 'FILTERED' | 'APPROVED' | 'DECLINED'

export function admissionStage(
  user: { status: MemberStatus; termsVersion: number | null },
  joinRequest: { status: RequestStatus } | null,
  currentTermsVersion: number,
): Stage {
  // Removal outranks every gate: a removed member sees the neutral screen and
  // nothing else (ADR 0069). A deleted account has no sessions, so this is only
  // a safe answer should one ever be asked about.
  if (user.status === 'REMOVED' || user.status === 'DELETED') return 'removed'
  // There is no phone step (ADR 0110): a user once held at needs_phone, in
  // local or preview data only, simply moves on to the next gate (Q3).
  if (user.termsVersion === null || user.termsVersion < currentTermsVersion) return 'needs_terms'
  if (user.status === 'ACTIVE') return 'active'

  switch (joinRequest?.status) {
    case undefined:
      return 'needs_door'
    case 'DECLINED':
      return 'request_declined'
    // FILTERED looks live until the cron declines it on the real clock (ADR
    // 0069). APPROVED on a PENDING user means the approval has not committed:
    // only status ACTIVE admits anyone.
    default:
      return 'request_pending'
  }
}

// ---- Withdrawing and deciding early (ADR 0119) ---------------------------------

/**
 * Join requests one account may send, ever. A pending request may be
 * withdrawn and sent again (a typo in a member's name), but each send is one
 * more try of the phrase: the cap keeps withdraw-and-resend from becoming an
 * unlimited phrase oracle, on top of the per-IP limit.
 */
export const JOIN_REQUEST_CAP = 3

/**
 * Whether the caller may withdraw their pending request: only at
 * request_pending (a decline is final), and only while a new request could
 * still be sent, so nobody withdraws into a door they can no longer use.
 * Depends on the caller's own count alone, never on whether the request is
 * CONFIRMING, WITH_OWNER or FILTERED (ADR 0037). A request sent before the
 * count existed reads 0 and counts as one.
 */
export function canWithdrawRequest(stage: Stage, joinRequestCount: number): boolean {
  return stage === 'request_pending' && Math.max(joinRequestCount, 1) < JOIN_REQUEST_CAP
}

/** The statuses a pending request is in; the ones a withdraw deletes. */
export const PENDING_REQUEST_STATUSES = ['CONFIRMING', 'WITH_OWNER', 'FILTERED'] as const satisfies readonly RequestStatus[]

/**
 * The statuses Yoyo may decide from: with her, or still confirming (she need
 * not wait out the deadline). Never FILTERED: she never sees one (ADR 0003, 0037).
 */
export const DECIDABLE_STATUSES = ['CONFIRMING', 'WITH_OWNER'] as const satisfies readonly RequestStatus[]

export function isDecidable(status: RequestStatus): boolean {
  return (DECIDABLE_STATUSES as readonly RequestStatus[]).includes(status)
}

export type InviteState ='valid' | 'expired' | 'used' | 'revoked'

// Precedence is revoked > used > expired. Revoking is a deliberate act (by the inviter, the
// owner, or removal of the inviter) and must never be masked by a passive state; it normally
// applies only to unused links, so revoked-and-used means a race and the deliberate act wins.
// Used beats expired because a link is single-use for good, whatever its date says.
export function inviteState(
  invite: { expiresAt: Date; usedAt: Date | null; revokedAt: Date | null },
  now: Date,
): InviteState {
  if (invite.revokedAt) return 'revoked'
  if (invite.usedAt) return 'used'
  return now.getTime() >= invite.expiresAt.getTime() ? 'expired' : 'valid'
}

export type ConfirmationAnswer = 'YES' | 'NO'
type Confirmation = { answer: ConfirmationAnswer | null }

// deadlineAt is stored on the JoinRequest row when it is created (createdAt +
// Settings.requestTimeoutHours), so changing the setting never moves a live request's deadline.
function pastDeadline(deadlineAt: Date, now: Date): boolean {
  return now.getTime() >= deadlineAt.getTime()
}

export function requestStage(
  confirmations: Confirmation[],
  deadlineAt: Date,
  now: Date,
): 'confirming' | 'with_owner' {
  const allAnswered = confirmations.every((c) => c.answer !== null)
  return allAnswered || pastDeadline(deadlineAt, now) ? 'with_owner' : 'confirming'
}

export type RequestWarning = 'said_no' | 'no_answer' | 'unmatched_name'

export function requestWarnings(input: {
  confirmations: Confirmation[]
  // How many people the requester named; fewer confirmations than this means a name matched no one.
  namedCount: number
  deadlineAt: Date
  now: Date
}): RequestWarning[] {
  const { confirmations, namedCount, deadlineAt, now } = input
  const warnings: RequestWarning[] = []
  if (confirmations.some((c) => c.answer === 'NO')) warnings.push('said_no')
  if (pastDeadline(deadlineAt, now) && confirmations.some((c) => c.answer === null)) {
    warnings.push('no_answer')
  }
  if (confirmations.length < namedCount) warnings.push('unmatched_name')
  return warnings
}

export function normalizeEmail(input: string): string {
  return input.trim().toLowerCase()
}

// The kinds we write and check (prisma/schema.prisma, ADR 0039). Old 'phone'
// and 'google' rows may still sit in BlockedIdentity; nothing presents those
// kinds any more (ADR 0110), so they never match.
export type BlockKind = 'email' | 'apple'
export type BlockEntry = { kind: BlockKind; valueHmac: string }

// Pure set membership. Callers normalise (normalizeEmail; provider subs are
// opaque and compared as given) and HMAC under IDENTITY_HMAC_KEY first, in blocklist.ts,
// because the stored rows are HMACs and never the identities themselves.
// Every identity the person presents is a candidate, so a new Apple ID cannot
// slip past a blocked email.
export function isBlocked(candidates: BlockEntry[], blocked: BlockEntry[]): boolean {
  const keys = new Set(blocked.map((b) => `${b.kind}:${b.valueHmac}`))
  return candidates.some((c) => keys.has(`${c.kind}:${c.valueHmac}`))
}

export function nameTokens(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
}

function levenshtein(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    }
    prev = cur
  }
  return prev[b.length]
}

function ratio(a: string, b: string): number {
  const longest = Math.max(a.length, b.length)
  return longest === 0 ? 0 : 1 - levenshtein(a, b) / longest
}

export function nameSimilarity(a: string, b: string): number {
  const ta = nameTokens(a)
  const tb = nameTokens(b)
  // Requesters type names however they remember them, so "Smith, Sarah" must still count.
  const asTyped = ratio(ta.join(' '), tb.join(' '))
  const sorted = ratio([...ta].sort().join(' '), [...tb].sort().join(' '))
  return Math.max(asTyped, sorted)
}

/**
 * Edits between two names, normalised and in either word order. The request
 * card flags a requester within 2 of a removed or blocked person (ADR 0053):
 * an absolute count, because a one-letter change to a short name is still the
 * same person trying again.
 */
export function nameDistance(a: string, b: string): number {
  const ta = nameTokens(a)
  const tb = nameTokens(b)
  return Math.min(
    levenshtein(ta.join(' '), tb.join(' ')),
    levenshtein([...ta].sort().join(' '), [...tb].sort().join(' ')),
  )
}

export const NAME_MATCH_THRESHOLD = 0.75

export type MemberMatch<M> =
  | { kind: 'match'; member: M; score: number }
  | { kind: 'none'; reason: 'no_candidate' | 'tie' }

/**
 * The one member `name` refers to, scored by `score` (nameSimilarity unless a
 * caller adds rules, as nameMatch.ts does). Deterministic code only: no model
 * is involved (ADR 0048).
 */
export function bestMember<M extends { name: string }>(
  name: string,
  members: M[],
  score: (typed: string, memberName: string) => number = nameSimilarity,
  threshold = NAME_MATCH_THRESHOLD,
): MemberMatch<M> {
  let best: { member: M; score: number } | null = null
  let tied = false
  for (const member of members) {
    const s = score(name, member.name)
    if (s < threshold) continue
    if (!best || s > best.score) {
      best = { member, score: s }
      tied = false
    } else if (s === best.score) {
      tied = true
    }
  }
  if (!best) return { kind: 'none', reason: 'no_candidate' }
  // Asking the wrong member would show them the requester's name, so ambiguity means no match.
  if (tied) return { kind: 'none', reason: 'tie' }
  return { kind: 'match', ...best }
}

export function matchMember<M extends { name: string }>(
  name: string,
  members: M[],
  threshold = NAME_MATCH_THRESHOLD,
): { member: M; score: number } | null {
  const result = bestMember(name, members, nameSimilarity, threshold)
  return result.kind === 'match' ? { member: result.member, score: result.score } : null
}
