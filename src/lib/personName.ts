// A name a person typed about themselves, cleaned for storing and for quoting
// in a text sent in the studio's voice (the member ask, ux §6.1). Anything
// that could turn that text into a different message is refused: line
// breaks, links, numbers, colons, slashes, @, invisible or direction-changing
// characters and emoji. What is left is letters (any script), combining
// marks, spaces, apostrophes, hyphens and periods (review of PR #100).
//
// Shared on purpose: the name a person gives on the terms screen
// (PATCH /api/v1/me, ADR 0110) uses this same rule, with a minimum of 1.

export const PERSON_NAME_MAX = 60

const ALLOWED = /^[\p{L}\p{M}'’\-. ]+$/u
// A period ends an initial or an abbreviation ("Kara L.", "J.R.", "St. John").
// Between two words it reads as a domain ("evil.example", "x.co").
const DOMAIN_LIKE = /\p{L}{2}\.\p{L}|\.\p{L}{2}/u
// Invisible fillers Unicode classes as letters (Hangul fillers) or a mark (the
// combining grapheme joiner), so ALLOWED alone lets them through: a "name"
// that looks blank or hides text. Every other script stays allowed.
const INVISIBLE = /[͏ᅟᅠㅤﾠ]/u
const INVISIBLE_ALL = /[͏ᅟᅠㅤﾠ]/gu
// Format characters (Cf): bidi marks, embeddings, overrides and isolates,
// zero-width spaces and joiners, the soft hyphen, the BOM, tag characters.
// None is visible; each can reorder or hide what a reader sees. The two
// joiners are judged apart, by what is on either side of them.
const FORMAT = /[^\P{Cf}\u200C\u200D]/gu
// A ZWJ between two emoji builds one emoji (a family, a skin-toned
// profession, a heart on fire); a ZWNJ after a letter (and its marks, such as
// a virama) and before another is spelling in Persian and Indic scripts. Any
// other joiner is hidden text and goes.
// Sticky: tried exactly at the joiner, with the whole text around it.
const EMOJI_ZWJ = /(?<=\p{Extended_Pictographic}[\u{FE0F}\p{Emoji_Modifier}]?)\u200D(?=\p{Extended_Pictographic})/uy
const LETTER_ZWNJ = /(?<=\p{L}\p{M}*)\u200C(?=\p{L})/uy
const JOINER = /[\u200C\u200D]/gu
// Control characters other than the whitespace a caller folds itself.
const CONTROL = /[^\P{Cc}\t\n\r\v\f]/gu

/**
 * Free text a person typed that Yoyo reads as written (a member's note on a
 * request card, issue #151): unlike a name it is not refused, only cleaned of
 * what can't be seen or changes the direction of what follows. Line breaks
 * and tabs are left for the caller to fold.
 */
export function stripHidden(text: string): string {
  const visible = text.replace(FORMAT, '').replace(INVISIBLE_ALL, '').replace(CONTROL, ' ')
  // Judged after the rest is gone, so a hidden character between an emoji
  // and its joiner can't make a wanted joiner look stray.
  return visible.replace(JOINER, (joiner, at: number) => {
    const keep = joiner === '\u200D' ? EMOJI_ZWJ : LETTER_ZWNJ
    keep.lastIndex = at
    return keep.test(visible) ? joiner : ''
  })
}

/**
 * A note a person wrote, as Yoyo reads it in full (a member's answer on a
 * request card, a voucher on a client's page): hidden characters stripped,
 * ends trimmed, line breaks inside kept. Null when nothing visible is left.
 */
export function cleanNote(note: string | null): string | null {
  if (note === null) return null
  return stripHidden(note).trim() || null
}

/** The cleaned name, or null. Spaces and tabs collapse to one space; NFC form. */
export function personName(input: unknown, { min = 2 }: { min?: number } = {}): string | null {
  if (typeof input !== 'string') return null
  const name = input.normalize('NFC').replace(/[ \t]+/g, ' ').trim()
  if (name.length < min || name.length > PERSON_NAME_MAX) return null
  if (!ALLOWED.test(name) || DOMAIN_LIKE.test(name) || INVISIBLE.test(name)) return null
  if (!/\p{L}/u.test(name)) return null
  return name
}
