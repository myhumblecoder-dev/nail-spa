import { describe, it, expect } from 'vitest'
import { matchName, memberScore } from './nameMatch'

// Shaped like the seed (Kara Lee, Mia Chen) plus two members a bare "Kat" fits
// equally well, and the people matching must never consider.
const members = [
  { id: 'kara', name: 'Kara Lee', status: 'ACTIVE', role: 'CLIENT' },
  { id: 'mia', name: 'Mia Chen', status: 'ACTIVE', role: 'CLIENT' },
  { id: 'katherine', name: 'Katherine Ng', status: 'ACTIVE', role: 'CLIENT' },
  { id: 'kate', name: 'Kate Moss', status: 'ACTIVE', role: 'CLIENT' },
  { id: 'yoyo', name: 'Yoyo Tran', status: 'ACTIVE', role: 'OWNER' },
  { id: 'rae', name: 'Rae Diaz', status: 'REMOVED', role: 'CLIENT' },
  { id: 'priya', name: 'Priya Shah', status: 'PENDING', role: 'CLIENT' },
  { id: 'nameless', name: null, status: 'ACTIVE', role: 'CLIENT' },
]

describe('matchName (epics S7.1 examples)', () => {
  it.each([
    ['kara lee', 'exact'],
    ['Kara L.', 'first name + last initial'],
    ['Karra Lee', 'Levenshtein 1'],
  ])('%s → Kara Lee (%s)', (typed) => {
    expect(matchName(typed, members)).toEqual({ kind: 'match', id: 'kara' })
  })

  it('Kat → none: two members tie, so nobody is asked (no model tie-break)', () => {
    expect(matchName('Kat', members)).toEqual({ kind: 'none', reason: 'tie' })
  })

  it('Jen S. → none: no candidate', () => {
    expect(matchName('Jen S.', members)).toEqual({ kind: 'none', reason: 'no_candidate' })
  })
})

describe('matchName rules', () => {
  it('matches a nickname to the full first name', () => {
    expect(matchName('Katie Ng', members)).toEqual({ kind: 'match', id: 'katherine' })
    expect(matchName('Jenny Smith', [{ id: 'j', name: 'Jennifer Smith' }])).toEqual({ kind: 'match', id: 'j' })
  })

  it('combines a nickname with a last initial', () => {
    expect(matchName('Jen S.', [{ id: 'j', name: 'Jennifer Smith' }])).toEqual({ kind: 'match', id: 'j' })
  })

  it('a unique first name alone is enough; a shared one is a tie', () => {
    expect(matchName('Mia', members)).toEqual({ kind: 'match', id: 'mia' })
    expect(matchName('Mia', [...members, { id: 'mia2', name: 'Mia Lopez' }])).toEqual({ kind: 'none', reason: 'tie' })
  })

  it('a last initial shared by two members is a tie', () => {
    const list = [
      { id: 'a', name: 'Kara Lee' },
      { id: 'b', name: 'Kara Long' },
    ]
    expect(matchName('Kara L.', list)).toEqual({ kind: 'none', reason: 'tie' })
  })

  it('a wrong last initial does not match', () => {
    expect(matchName('Kara B.', [{ id: 'kara', name: 'Kara Lee' }])).toEqual({ kind: 'none', reason: 'no_candidate' })
  })

  it('a full name still beats a bare first-name hit on someone else', () => {
    const list = [
      { id: 'a', name: 'Kara Lee' },
      { id: 'b', name: 'Kara Jones' },
    ]
    expect(matchName('Kara Lee', list)).toEqual({ kind: 'match', id: 'a' })
  })

  it('never matches the owner, or anyone not ACTIVE', () => {
    expect(matchName('Yoyo Tran', members)).toEqual({ kind: 'none', reason: 'no_candidate' })
    expect(matchName('Rae Diaz', members)).toEqual({ kind: 'none', reason: 'no_candidate' })
    expect(matchName('Priya Shah', members)).toEqual({ kind: 'none', reason: 'no_candidate' })
  })

  it('ignores blank input', () => {
    expect(matchName('  .. ', members)).toEqual({ kind: 'none', reason: 'no_candidate' })
  })
})

describe('memberScore', () => {
  it('is never below plain nameSimilarity', () => {
    expect(memberScore('Smith, Sarah', 'Sarah Smith')).toBe(1)
  })

  it('does not read a surname as a first name', () => {
    expect(memberScore('Lee', 'Kara Lee')).toBeLessThan(0.75)
  })
})
