import { describe, it, expect } from 'vitest'
import { personName, PERSON_NAME_MAX } from './personName'

describe('personName', () => {
  it('trims and collapses spaces and tabs', () => {
    expect(personName('  Nina \t  Park ')).toBe('Nina Park')
  })

  it.each([
    'Nina Park',
    "Siobhán O'Neil",
    'Siobhán O’Neil',
    'Mary-Kate Olsen',
    'Kara L.',
    'Zoë Renée',
    'José', // decomposed: e + combining acute accent
    '李小龙',
    'Ngọc Anh',
    'J.R. Smith',
    'St. John',
    'Mary Smith Jr.',
  ])('accepts %s', (name) => {
    expect(personName(name)).not.toBeNull()
  })

  it('keeps the name as typed, apart from whitespace and NFC form', () => {
    expect(personName('José Park')).toBe('José Park')
  })

  it('is 2 to 60 characters by default', () => {
    expect(personName('Al')).toBe('Al')
    expect(personName('a'.repeat(PERSON_NAME_MAX))).toBe('a'.repeat(60))
    expect(personName('N')).toBeNull()
    expect(personName('a'.repeat(61))).toBeNull()
  })

  it('takes a lower minimum for callers that allow one letter', () => {
    expect(personName('N', { min: 1 })).toBe('N')
  })

  it.each([
    ['the phishing payload from review', 'Nina\nVisit evil.example/pay now'],
    ['a carriage return', 'Nina\rPark'],
    ['a line separator', 'Nina Park'],
    ['a URL', 'https://evil.example'],
    ['a bare domain path', 'evil.example/pay'],
    // Periods are for initials and abbreviations; a dot between words is a domain.
    ['a bare domain', 'Nina Visit evil.example'],
    ['a short domain', 'Nina x.co'],
    ['a colon', 'Nina: pay now'],
    ['digits', 'Nina 2'],
    ['a phone number', 'Call 5555550100'],
    ['an @', 'nina@example.com'],
    ['a right-to-left override', 'Nina‮Park'],
    ['a zero-width space', 'Nina​Park'],
    ['emoji', 'Nina 💅'],
    ['only punctuation', "-.' "],
    ['blank', '   '],
    ['not a string', 7],
    ['null', null],
  ])('refuses %s', (_label, bad) => {
    expect(personName(bad)).toBeNull()
  })
})
