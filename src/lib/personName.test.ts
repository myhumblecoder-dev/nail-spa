import { describe, it, expect } from 'vitest'
import { cleanNote, personName, PERSON_NAME_MAX, stripHidden } from './personName'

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
    '김민지', // real Hangul syllables stay allowed
    'さくら',
    'Анна Петрова',
    'نور',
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
    // Invisible fillers that Unicode classes as letters or marks (owner
    // ruling on #100): they would let a "name" look blank or hide text.
    ['a Hangul filler (U+3164)', 'NinaㅤPark'],
    ['only Hangul fillers', 'ㅤㅤ'],
    ['a Hangul choseong filler (U+115F)', 'Nina ᅟPark'],
    ['a Hangul jungseong filler (U+1160)', 'Nina ᅠPark'],
    ['a halfwidth Hangul filler (U+FFA0)', 'NinaﾠPark'],
    ['a combining grapheme joiner (U+034F)', 'Ni͏na Park'],
    ['only punctuation', "-.' "],
    ['blank', '   '],
    ['not a string', 7],
    ['null', null],
  ])('refuses %s', (_label, bad) => {
    expect(personName(bad)).toBeNull()
  })
})

describe('stripHidden (free text Yoyo reads, issue #151)', () => {
  it('drops bidi controls, zero-width and other format characters, and the invisible fillers personName refuses', () => {
    expect(stripHidden('\u202Eab\u200Bc\u2066d\u2069e\u00ADf\uFEFFg\u2060h\u200E\u200F\u061C\u3164\u115F\u1160\uFFA0\u034F\u{E0041}')).toBe(
      'abcdefgh',
    )
  })

  it('turns other control characters into a space and keeps line breaks for the caller to fold', () => {
    expect(stripHidden('a\u0007b\nc\td')).toBe('a b\nc\td')
  })

  it('leaves every script, accents and punctuation as typed', () => {
    const text = "Siobhán O’Neil, 李小龙 — Zoë: \"lovely\" (2x!) نور"
    expect(stripHidden(text)).toBe(text)
  })
})

describe('stripHidden keeps the joiners spelling and emoji need (#166 review)', () => {
  it.each([
    ['a family emoji (ZWJ between emoji)', '\u{1F469}\u200D\u{1F469}\u200D\u{1F467}'],
    ['a skin-toned profession emoji', '\u{1F469}\u{1F3FD}\u200D\u{1F4BB}'],
    ['a heart on fire (variation selector before the ZWJ)', '\u2764\uFE0F\u200D\u{1F525}'],
    ['Persian (ZWNJ between letters)', '\u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u0645'],
    ['Hindi (ZWNJ after a virama)', '\u0915\u094D\u200C\u0937'],
  ])('keeps %s', (_, text) => {
    expect(stripHidden(text)).toBe(text)
  })

  it.each([
    ['a ZWJ between letters', 'ab\u200Dcd', 'abcd'],
    ['a ZWNJ between emoji', '\u{1F469}\u200C\u{1F467}', '\u{1F469}\u{1F467}'],
    ['joiners at the ends', '\u200Dabc\u200C', 'abc'],
    ['a joiner beside a space', 'ab \u200C cd \u200D\u{1F525}', 'ab  cd \u{1F525}'],
  ])('drops %s', (_, text, clean) => {
    expect(stripHidden(text)).toBe(clean)
  })
})

describe('cleanNote', () => {
  it('strips hidden characters and trims, keeping line breaks inside', () => {
    expect(cleanNote(' \u202EGym\u200B friend,\nlovely.\u2066 ')).toBe('Gym friend,\nlovely.')
  })

  it('is null for no note, or a note of only hidden characters and spaces', () => {
    expect(cleanNote(null)).toBeNull()
    expect(cleanNote('')).toBeNull()
    expect(cleanNote(' \u200B\u202E\u3164 \n')).toBeNull()
  })
})
