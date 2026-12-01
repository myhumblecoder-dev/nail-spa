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
  normalizePhone,
  normalizeEmail,
  isBlocked,
  nameSimilarity,
  matchMember,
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

  it('is valid before expiry and unused', () => {
    expect(inviteState({ expiresAt: future, usedAt: null }, now)).toBe('valid')
  })

  it('is expired at or after expiresAt', () => {
    expect(inviteState({ expiresAt: past, usedAt: null }, now)).toBe('expired')
    expect(inviteState({ expiresAt: now, usedAt: null }, now)).toBe('expired')
  })

  it('reports used ahead of expired, since a link is single-use for good', () => {
    expect(inviteState({ expiresAt: past, usedAt: past }, now)).toBe('used')
    expect(inviteState({ expiresAt: future, usedAt: past }, now)).toBe('used')
  })
})

describe('requestStage', () => {
  const createdAt = new Date('2026-12-01T00:00:00Z')
  const soon = new Date('2026-12-01T10:00:00Z')
  const after48h = new Date('2026-12-03T00:00:00Z')

  it('waits for confirmations while some are unanswered and time remains', () => {
    expect(requestStage([{ answer: 'YES' }, { answer: null }], createdAt, soon)).toBe('confirming')
  })

  it('goes to the owner once everyone has answered', () => {
    expect(requestStage([{ answer: 'YES' }, { answer: 'NO' }], createdAt, soon)).toBe('with_owner')
  })

  it('goes to the owner when the timeout passes, answered or not', () => {
    expect(requestStage([{ answer: null }, { answer: null }], createdAt, after48h)).toBe('with_owner')
  })

  it('honours a custom timeout', () => {
    expect(requestStage([{ answer: null }], createdAt, soon, 10)).toBe('with_owner')
    expect(requestStage([{ answer: null }], createdAt, soon, 11)).toBe('confirming')
  })

  it('goes straight to the owner when no named member matched, as there is no one to wait for', () => {
    expect(requestStage([], createdAt, soon)).toBe('with_owner')
  })
})

describe('requestWarnings', () => {
  const createdAt = new Date('2026-12-01T00:00:00Z')
  const soon = new Date('2026-12-01T10:00:00Z')
  const after48h = new Date('2026-12-03T00:00:00Z')

  it('is empty when both named members matched and said yes', () => {
    expect(
      requestWarnings({ confirmations: [{ answer: 'YES' }, { answer: 'YES' }], namedCount: 2, createdAt, now: soon }),
    ).toEqual([])
  })

  it('flags any no', () => {
    expect(
      requestWarnings({ confirmations: [{ answer: 'YES' }, { answer: 'NO' }], namedCount: 2, createdAt, now: soon }),
    ).toEqual(['said_no'])
  })

  it('flags members who never answered once the timeout has passed', () => {
    const c = [{ answer: 'YES' as const }, { answer: null }]
    expect(requestWarnings({ confirmations: c, namedCount: 2, createdAt, now: soon })).toEqual([])
    expect(requestWarnings({ confirmations: c, namedCount: 2, createdAt, now: after48h })).toEqual(['no_answer'])
  })

  it('flags a named person who matched no member', () => {
    expect(
      requestWarnings({ confirmations: [{ answer: 'YES' }], namedCount: 2, createdAt, now: soon }),
    ).toEqual(['unmatched_name'])
  })
})

describe('normalizePhone', () => {
  it('turns a 10-digit US number into E.164 whatever the punctuation', () => {
    expect(normalizePhone('(415) 555-0123')).toBe('+14155550123')
    expect(normalizePhone('415.555.0123')).toBe('+14155550123')
  })

  it('accepts 11 digits with a leading 1', () => {
    expect(normalizePhone('1 415 555 0123')).toBe('+14155550123')
  })

  it('keeps an explicit international number', () => {
    expect(normalizePhone('+44 20 7946 0958')).toBe('+442079460958')
  })

  it('returns null for anything it cannot place', () => {
    expect(normalizePhone('555-0123')).toBeNull()
    expect(normalizePhone('2 415 555 0123')).toBeNull()
    expect(normalizePhone('+12')).toBeNull()
    expect(normalizePhone('')).toBeNull()
  })
})

describe('normalizeEmail', () => {
  it('trims and lowercases', () => {
    expect(normalizeEmail('  Kara.Lee@Example.COM ')).toBe('kara.lee@example.com')
  })
})

describe('isBlocked', () => {
  const blocked = [
    { kind: 'phone' as const, value: '+14155550123' },
    { kind: 'email' as const, value: 'kara@example.com' },
    { kind: 'provider' as const, value: 'apple:000123.abc' },
  ]

  it('matches a phone written differently from how it was blocked', () => {
    expect(isBlocked({ phone: '(415) 555-0123' }, blocked)).toBe(true)
  })

  it('matches an email regardless of case', () => {
    expect(isBlocked({ email: 'KARA@example.com ' }, blocked)).toBe(true)
  })

  it('matches a sign-in provider id exactly', () => {
    expect(isBlocked({ providerId: 'apple:000123.abc' }, blocked)).toBe(true)
    expect(isBlocked({ providerId: 'apple:000123.ABC' }, blocked)).toBe(false)
  })

  it('blocks if any one identity matches', () => {
    expect(isBlocked({ phone: '+15555550000', email: 'kara@example.com' }, blocked)).toBe(true)
  })

  it('lets through identities that match nothing, including an empty one', () => {
    expect(isBlocked({ phone: '+15555550000', email: 'other@example.com' }, blocked)).toBe(false)
    expect(isBlocked({}, blocked)).toBe(false)
  })

  it('does not treat a phone value as an email or vice versa', () => {
    expect(isBlocked({ email: '+14155550123' }, blocked)).toBe(false)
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
