import { createHash, timingSafeEqual } from 'node:crypto'

export type MemberStatus = 'PENDING' | 'ACTIVE' | 'REMOVED'

// Owner is depth 0; the PRD caps the tree at two levels below her.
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

export type InviteState = 'valid' | 'expired' | 'used'

export function inviteState(invite: { expiresAt: Date; usedAt: Date | null }, now: Date): InviteState {
  if (invite.usedAt) return 'used'
  return now.getTime() >= invite.expiresAt.getTime() ? 'expired' : 'valid'
}

export type ConfirmationAnswer = 'YES' | 'NO'
type Confirmation = { answer: ConfirmationAnswer | null }

export const REQUEST_TIMEOUT_HOURS = 48

function timedOut(createdAt: Date, now: Date, timeoutHours: number): boolean {
  return now.getTime() - createdAt.getTime() >= timeoutHours * 3_600_000
}

export function requestStage(
  confirmations: Confirmation[],
  createdAt: Date,
  now: Date,
  timeoutHours = REQUEST_TIMEOUT_HOURS,
): 'confirming' | 'with_owner' {
  const allAnswered = confirmations.every((c) => c.answer !== null)
  return allAnswered || timedOut(createdAt, now, timeoutHours) ? 'with_owner' : 'confirming'
}

export type RequestWarning = 'said_no' | 'no_answer' | 'unmatched_name'

export function requestWarnings(input: {
  confirmations: Confirmation[]
  // How many people the requester named; fewer confirmations than this means a name matched no one.
  namedCount: number
  createdAt: Date
  now: Date
  timeoutHours?: number
}): RequestWarning[] {
  const { confirmations, namedCount, createdAt, now, timeoutHours = REQUEST_TIMEOUT_HOURS } = input
  const warnings: RequestWarning[] = []
  if (confirmations.some((c) => c.answer === 'NO')) warnings.push('said_no')
  if (timedOut(createdAt, now, timeoutHours) && confirmations.some((c) => c.answer === null)) {
    warnings.push('no_answer')
  }
  if (confirmations.length < namedCount) warnings.push('unmatched_name')
  return warnings
}

// Deliberately small: the studio's clients are local, and Twilio Verify is the real
// check that a number works. This only has to make the same number compare equal.
export function normalizePhone(input: string, defaultCountry: 'US' = 'US'): string | null {
  const digits = input.replace(/\D/g, '')
  if (input.trim().startsWith('+')) {
    return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : null
  }
  if (defaultCountry === 'US') {
    if (digits.length === 10) return `+1${digits}`
    if (digits.length === 11 && digits.startsWith('1')) return `+${digits}`
  }
  return null
}

export function normalizeEmail(input: string): string {
  return input.trim().toLowerCase()
}

export type BlockedIdentity = { kind: 'phone' | 'email' | 'provider'; value: string }

export function isBlocked(
  identity: { phone?: string | null; email?: string | null; providerId?: string | null },
  blocked: BlockedIdentity[],
): boolean {
  const candidates: BlockedIdentity[] = []
  const phone = identity.phone ? normalizePhone(identity.phone) : null
  if (phone) candidates.push({ kind: 'phone', value: phone })
  if (identity.email) candidates.push({ kind: 'email', value: normalizeEmail(identity.email) })
  // Provider subjects are opaque and case-sensitive, so they are compared as given.
  if (identity.providerId) candidates.push({ kind: 'provider', value: identity.providerId })
  return candidates.some((c) => blocked.some((b) => b.kind === c.kind && b.value === c.value))
}

function nameTokens(s: string): string[] {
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

export const NAME_MATCH_THRESHOLD = 0.75

export function matchMember<M extends { name: string }>(
  name: string,
  members: M[],
  threshold = NAME_MATCH_THRESHOLD,
): { member: M; score: number } | null {
  let best: { member: M; score: number } | null = null
  let tied = false
  for (const member of members) {
    const score = nameSimilarity(name, member.name)
    if (score < threshold) continue
    if (!best || score > best.score) {
      best = { member, score }
      tied = false
    } else if (score === best.score) {
      tied = true
    }
  }
  // Asking the wrong member would show them the requester's name, so ambiguity means no match.
  return tied ? null : best
}
