import { bestMember, nameSimilarity, nameTokens, NAME_MATCH_THRESHOLD } from './membership'
import { sameFirstName } from './nicknames'

// Matching a requester's "two people who know me" to members: deterministic
// code only, and a tie is no match (ADR 0048). This file adds the rules
// requesters actually type on top of membership.nameSimilarity (ADR 0087):
//
//   "Kara L."   first name + last initial       → INITIAL_SCORE
//   "Katie Ng"  a nickname for the first name   → nameSimilarity with it swapped
//   "Mia"       a first name alone              → exactly the threshold
//
// The fixed scores sit below an exact or one-typo full name, so a full name
// still wins over someone who only shares a first name, and two members who
// fit a rule equally well tie and nobody is asked.

const INITIAL_SCORE = 0.9
const FIRST_NAME_ONLY_SCORE = NAME_MATCH_THRESHOLD

export type NameMatch = { kind: 'match'; id: string } | { kind: 'none'; reason: 'no_candidate' | 'tie' }

export type MatchCandidate = {
  id: string
  name: string | null
  /** When given, anything but an ACTIVE client is skipped (the owner is never asked). */
  status?: string
  role?: string
}

/** How well `typed` names the member called `memberName`, 0..1. */
export function memberScore(typed: string, memberName: string): number {
  const base = nameSimilarity(typed, memberName)
  const t = nameTokens(typed)
  const m = nameTokens(memberName)
  if (t.length === 0 || m.length === 0 || !sameFirstName(t[0], m[0])) return base

  let score = base
  if (t[0] !== m[0]) {
    score = Math.max(score, nameSimilarity([m[0], ...t.slice(1)].join(' '), memberName))
  }
  const initial = t[1]
  if (t.length === 2 && initial.length === 1 && m.length >= 2 && m[m.length - 1].startsWith(initial)) {
    score = Math.max(score, INITIAL_SCORE)
  }
  if (t.length === 1) score = Math.max(score, FIRST_NAME_ONLY_SCORE)
  return score
}

export function matchName(typed: string, members: MatchCandidate[]): NameMatch {
  if (nameTokens(typed).length === 0) return { kind: 'none', reason: 'no_candidate' }
  const eligible = members.filter(
    (m): m is MatchCandidate & { name: string } =>
      !!m.name && (m.status ?? 'ACTIVE') === 'ACTIVE' && (m.role ?? 'CLIENT') !== 'OWNER',
  )
  const result = bestMember(typed, eligible, memberScore)
  return result.kind === 'match' ? { kind: 'match', id: result.member.id } : result
}
