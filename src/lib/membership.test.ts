import { describe, it, expect } from 'vitest'
import {
  MAX_DEPTH,
  REQUEST_DEPTH,
  canInvite,
  inviteeDepth,
  phraseMatches,
  inviteState,
  requestStage,
  requestWarnings,
  normalizeEmail,
  isBlocked,
  nameSimilarity,
  nameDistance,
  matchMember,
  bestMember,
  admissionStage,
  JOIN_REQUEST_CAP,
  canWithdrawRequest,
  isDecidable,
} from './membership'

describe('canInvite', () => {
  it('lets the owner and level-1 members invite', () => {
    expect(canInvite({ status: 'ACTIVE', depth: 0 })).toBe(true)
    expect(canInvite({ status: 'ACTIVE', depth: 1 })).toBe(true)
  })

  it('stops level-2 members, so the tree never grows past MAX_DEPTH', () => {
    expect(canInvite({ status: 'ACTIVE', depth: MAX_DEPTH })).toBe(false)
  })

  it('refuses members who are not active', () => {
    expect(canInvite({ status: 'PENDING', depth: 1 })).toBe(false)
    expect(canInvite({ status: 'REMOVED', depth: 0 })).toBe(false)
  })

  it('refuses a deleted account, whose row survives only as a tombstone', () => {
    expect(canInvite({ status: 'DELETED', depth: 1 })).toBe(false)
  })
})

describe('inviteeDepth', () => {
  it('places the invitee one level below the inviter', () => {
    expect(inviteeDepth(0)).toBe(1)
    expect(inviteeDepth(1)).toBe(2)
  })

  it('throws rather than admit someone past MAX_DEPTH', () => {
    expect(() => inviteeDepth(2)).toThrow()
  })
})

describe('REQUEST_DEPTH', () => {
  it('admits approved phrase requests at the deepest level', () => {
    expect(REQUEST_DEPTH).toBe(2)
  })
})

describe('phraseMatches', () => {
  it('accepts the exact phrase', () => {
    expect(phraseMatches('babycakes', 'babycakes')).toBe(true)
  })

  it('forgives case, surrounding and repeated whitespace', () => {
    expect(phraseMatches('  BabyCakes ', 'babycakes')).toBe(true)
    expect(phraseMatches('baby   cakes', 'Baby cakes')).toBe(true)
  })

  it('rejects a different phrase, including prefixes and different lengths', () => {
    expect(phraseMatches('babycake', 'babycakes')).toBe(false)
    expect(phraseMatches('babycakesx', 'babycakes')).toBe(false)
    expect(phraseMatches('', 'babycakes')).toBe(false)
  })
})

describe('inviteState', () => {
  const now = new Date('2026-12-01T12:00:00Z')
  const future = new Date('2026-12-08T12:00:00Z')
  const past = new Date('2026-11-30T12:00:00Z')
  const fresh = { expiresAt: future, usedAt: null, revokedAt: null }

  it('is valid before expiry, unused and unrevoked', () => {
    expect(inviteState(fresh, now)).toBe('valid')
  })

  it('is expired at or after expiresAt', () => {
    expect(inviteState({ ...fresh, expiresAt: past }, now)).toBe('expired')
    expect(inviteState({ ...fresh, expiresAt: now }, now)).toBe('expired')
  })

  it('reports used ahead of expired, since a link is single-use for good', () => {
    expect(inviteState({ ...fresh, expiresAt: past, usedAt: past }, now)).toBe('used')
    expect(inviteState({ ...fresh, usedAt: past }, now)).toBe('used')
  })

  it('is revoked once revokedAt is set, ahead of used and expired', () => {
    expect(inviteState({ ...fresh, revokedAt: past }, now)).toBe('revoked')
    expect(inviteState({ ...fresh, expiresAt: past, revokedAt: past }, now)).toBe('revoked')
    expect(inviteState({ ...fresh, usedAt: past, revokedAt: past }, now)).toBe('revoked')
  })
})

describe('requestStage', () => {
  // deadlineAt comes from the JoinRequest row (createdAt + Settings.requestTimeoutHours).
  const deadlineAt = new Date('2026-12-03T00:00:00Z')
  const soon = new Date('2026-12-01T10:00:00Z')

  it('waits for confirmations while some are unanswered and the deadline is ahead', () => {
    expect(requestStage([{ answer: 'YES' }, { answer: null }], deadlineAt, soon)).toBe('confirming')
  })

  it('goes to the owner once everyone has answered', () => {
    expect(requestStage([{ answer: 'YES' }, { answer: 'NO' }], deadlineAt, soon)).toBe('with_owner')
  })

  it('goes to the owner at or after the deadline, answered or not', () => {
    expect(requestStage([{ answer: null }, { answer: null }], deadlineAt, deadlineAt)).toBe('with_owner')
    expect(requestStage([{ answer: null }], deadlineAt, new Date('2026-12-02T23:59:59Z'))).toBe('confirming')
  })

  it('goes straight to the owner when no named member matched, as there is no one to wait for', () => {
    expect(requestStage([], deadlineAt, soon)).toBe('with_owner')
  })
})

describe('requestWarnings', () => {
  const deadlineAt = new Date('2026-12-03T00:00:00Z')
  const soon = new Date('2026-12-01T10:00:00Z')

  it('is empty when both named members matched and said yes', () => {
    expect(
      requestWarnings({ confirmations: [{ answer: 'YES' }, { answer: 'YES' }], namedCount: 2, deadlineAt, now: soon }),
    ).toEqual([])
  })

  it('flags any no', () => {
    expect(
      requestWarnings({ confirmations: [{ answer: 'YES' }, { answer: 'NO' }], namedCount: 2, deadlineAt, now: soon }),
    ).toEqual(['said_no'])
  })

  it('flags members who never answered once the deadline has passed', () => {
    const c = [{ answer: 'YES' as const }, { answer: null }]
    expect(requestWarnings({ confirmations: c, namedCount: 2, deadlineAt, now: soon })).toEqual([])
    expect(requestWarnings({ confirmations: c, namedCount: 2, deadlineAt, now: deadlineAt })).toEqual(['no_answer'])
  })

  it('flags a named person who matched no member', () => {
    expect(
      requestWarnings({ confirmations: [{ answer: 'YES' }], namedCount: 2, deadlineAt, now: soon }),
    ).toEqual(['unmatched_name'])
  })
})

describe('normalizeEmail', () => {
  it('trims and lowercases', () => {
    expect(normalizeEmail('  Kara.Lee@Example.COM ')).toBe('kara.lee@example.com')
  })
})

describe('isBlocked', () => {
  // Opaque stand-ins for HMAC-SHA256(IDENTITY_HMAC_KEY, normalised value); blocklist.ts makes the real ones.
  const blocked = [
    { kind: 'email' as const, valueHmac: 'h-email-kara' },
    { kind: 'apple' as const, valueHmac: 'h-apple-kara' },
  ]

  it('matches a blocked Apple sub', () => {
    expect(isBlocked([{ kind: 'apple', valueHmac: 'h-apple-kara' }], blocked)).toBe(true)
  })

  it('still catches a blocked email when the person signs in with a fresh Apple ID', () => {
    expect(
      isBlocked(
        [
          { kind: 'apple', valueHmac: 'h-apple-new' },
          { kind: 'email', valueHmac: 'h-email-new' },
          { kind: 'email', valueHmac: 'h-email-kara' },
        ],
        blocked,
      ),
    ).toBe(true)
  })

  it('does not match the same value under a different kind', () => {
    expect(isBlocked([{ kind: 'email', valueHmac: 'h-apple-kara' }], blocked)).toBe(false)
    expect(isBlocked([{ kind: 'apple', valueHmac: 'h-email-kara' }], blocked)).toBe(false)
  })

  it('lets through candidates that match nothing, including none at all', () => {
    expect(isBlocked([{ kind: 'email', valueHmac: 'h-email-other' }], blocked)).toBe(false)
    expect(isBlocked([], blocked)).toBe(false)
    expect(isBlocked([{ kind: 'email', valueHmac: 'h-email-kara' }], [])).toBe(false)
  })
})

describe('nameSimilarity', () => {
  it('scores identical names 1 regardless of case, spacing and punctuation', () => {
    expect(nameSimilarity('Sarah Smith', '  sarah   SMITH.')).toBe(1)
  })

  it('scores a near-miss spelling high', () => {
    expect(nameSimilarity('Sar Smith', 'Sarah Smith')).toBeGreaterThan(0.75)
  })

  it('ignores word order', () => {
    expect(nameSimilarity('Smith, Sarah', 'Sarah Smith')).toBe(1)
  })

  it('scores unrelated names low', () => {
    expect(nameSimilarity('Bob Jones', 'Sarah Smith')).toBeLessThan(0.5)
  })

  it('stays within 0..1, including for empty input', () => {
    expect(nameSimilarity('', '')).toBe(0)
    expect(nameSimilarity('', 'Sarah')).toBe(0)
  })
})

describe('matchMember', () => {
  const members = [
    { id: 'm1', name: 'Sarah Smith' },
    { id: 'm2', name: 'Kara Lee' },
    { id: 'm3', name: 'John Park' },
    { id: 'm4', name: 'Joan Park' },
  ]

  it('finds the member a misspelt name refers to', () => {
    expect(matchMember('Sar Smith', members)?.member.id).toBe('m1')
  })

  it('prefers the exact match over a close one', () => {
    expect(matchMember('John Park', members)?.member.id).toBe('m3')
  })

  it('returns null when nobody is close enough', () => {
    expect(matchMember('Bob Jones', members)).toBeNull()
  })

  it('returns null on a tie rather than ask the wrong person about the requester', () => {
    expect(matchMember('Jon Park', members)).toBeNull()
  })
})

describe('bestMember', () => {
  const members = [
    { id: 'm1', name: 'Sarah Smith' },
    { id: 'm3', name: 'John Park' },
    { id: 'm4', name: 'Joan Park' },
  ]

  it('says why there is no match: nobody close enough', () => {
    expect(bestMember('Bob Jones', members)).toEqual({ kind: 'none', reason: 'no_candidate' })
  })

  it('says why there is no match: a tie for best', () => {
    expect(bestMember('Jon Park', members)).toEqual({ kind: 'none', reason: 'tie' })
  })

  it('returns the winner and its score', () => {
    expect(bestMember('John Park', members)).toMatchObject({ kind: 'match', member: { id: 'm3' }, score: 1 })
  })

  it('a later higher score clears an earlier tie', () => {
    const list = [
      { id: 'a', name: 'Jon Parks' },
      { id: 'b', name: 'Jon Parke' },
      { id: 'c', name: 'Jon Park' },
    ]
    expect(bestMember('Jon Park', list)).toMatchObject({ kind: 'match', member: { id: 'c' } })
  })

  it('takes a scorer, so callers can add rules without forking the tie logic', () => {
    const score = (_typed: string, name: string) => (name.startsWith('J') ? 0.8 : 0)
    expect(bestMember('x', members, score)).toEqual({ kind: 'none', reason: 'tie' })
    expect(bestMember('x', [members[0], members[1]], score)).toMatchObject({
      kind: 'match',
      member: { id: 'm3' },
      score: 0.8,
    })
  })
})

describe('admissionStage', () => {
  // No phone field anywhere (ADR 0110): the order is sign in → terms → admitted.
  const base = { status: 'PENDING' as const, termsVersion: 1 }
  const stage = (over: Partial<Parameters<typeof admissionStage>[0]> = {}, request: Parameters<typeof admissionStage>[1] = null, current = 1) =>
    admissionStage({ ...base, ...over }, request, current)

  it('starts a new sign-in at needs_terms: there is no phone step (ADR 0110)', () => {
    expect(stage({ termsVersion: null })).toBe('needs_terms')
  })

  it('moves a user who was at needs_phone straight on, ignoring any old phone field (Q3)', () => {
    // Local or preview rows from before the change carry phoneVerifiedAt: null.
    const legacy = { status: 'PENDING' as const, termsVersion: null, phoneVerifiedAt: null }
    expect(admissionStage(legacy, null, 1)).toBe('needs_terms')
    expect(admissionStage({ ...legacy, termsVersion: 1 }, null, 1)).toBe('needs_door')
    expect(admissionStage({ ...legacy, status: 'ACTIVE', termsVersion: 1 }, null, 1)).toBe('active')
  })

  it('is needs_terms until the current version is accepted', () => {
    expect(stage({ termsVersion: null })).toBe('needs_terms')
    expect(stage({ termsVersion: 1 }, null, 2)).toBe('needs_terms')
  })

  it('moves an ACTIVE member back to needs_terms when the terms change (ADR 0034)', () => {
    expect(stage({ status: 'ACTIVE', termsVersion: 1 }, null, 2)).toBe('needs_terms')
  })

  it('is active for an ACTIVE member on the current terms', () => {
    expect(stage({ status: 'ACTIVE' })).toBe('active')
    expect(stage({ status: 'ACTIVE', termsVersion: 3 }, null, 2)).toBe('active')
  })

  it('is needs_door for a PENDING person with no join request', () => {
    expect(stage()).toBe('needs_door')
  })

  it.each([
    ['CONFIRMING', 'request_pending'],
    ['WITH_OWNER', 'request_pending'],
    // A filtered request must look exactly like a live one until it is declined (ADR 0069).
    ['FILTERED', 'request_pending'],
    ['DECLINED', 'request_declined'],
  ] as const)('maps a %s request to %s', (status, expected) => {
    expect(stage({}, { status })).toBe(expected)
  })

  it('never admits on an APPROVED request alone: only status ACTIVE is admission', () => {
    expect(stage({}, { status: 'APPROVED' })).toBe('request_pending')
  })

  it('is removed for a REMOVED or DELETED person, before every other gate', () => {
    expect(stage({ status: 'REMOVED' })).toBe('removed')
    expect(stage({ status: 'REMOVED', termsVersion: null })).toBe('removed')
    expect(stage({ status: 'DELETED' })).toBe('removed')
  })
})

describe('nameDistance', () => {
  it('counts edits between normalised names, in either word order', () => {
    expect(nameDistance('Priya Shah', 'priya shah')).toBe(0)
    expect(nameDistance('Priya Shah', 'Shah, Priya')).toBe(0)
    expect(nameDistance('Priya Shah', 'Priya Shaw')).toBe(1)
    expect(nameDistance('Jamie Ortiz', 'Jamie Ortez')).toBe(1)
    expect(nameDistance('Priya Shah', 'Priyanka Sharma')).toBeGreaterThan(2)
  })
})

describe('JOIN_REQUEST_CAP and canWithdrawRequest (ADR 0119)', () => {
  it('is three requests per account, ever', () => {
    expect(JOIN_REQUEST_CAP).toBe(3)
  })

  it('a pending requester may withdraw while they have requests left to send', () => {
    expect(canWithdrawRequest('request_pending', 1)).toBe(true)
    expect(canWithdrawRequest('request_pending', 2)).toBe(true)
  })

  it('not once the last request has been sent: withdrawing would leave them at the door with none left', () => {
    expect(canWithdrawRequest('request_pending', 3)).toBe(false)
    expect(canWithdrawRequest('request_pending', 4)).toBe(false)
  })

  it('a request sent before the count existed (0) counts as one', () => {
    expect(canWithdrawRequest('request_pending', 0)).toBe(true)
  })

  it.each(['needs_terms', 'needs_door', 'request_declined', 'active', 'removed'] as const)(
    'never at %s: a decline is final, and there is nothing else to withdraw',
    (stage) => {
      expect(canWithdrawRequest(stage, 1)).toBe(false)
    },
  )
})

describe('isDecidable (ADR 0119)', () => {
  it('Yoyo may decide a request while it is confirming or with her', () => {
    expect(isDecidable('CONFIRMING')).toBe(true)
    expect(isDecidable('WITH_OWNER')).toBe(true)
  })

  it('never a filtered one (ADR 0037), nor one already decided', () => {
    expect(isDecidable('FILTERED')).toBe(false)
    expect(isDecidable('APPROVED')).toBe(false)
    expect(isDecidable('DECLINED')).toBe(false)
  })
})
