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

/** The cleaned name, or null. Spaces and tabs collapse to one space; NFC form. */
export function personName(input: unknown, { min = 2 }: { min?: number } = {}): string | null {
  if (typeof input !== 'string') return null
  const name = input.normalize('NFC').replace(/[ \t]+/g, ' ').trim()
  if (name.length < min || name.length > PERSON_NAME_MAX) return null
  if (!ALLOWED.test(name) || DOMAIN_LIKE.test(name) || INVISIBLE.test(name)) return null
  if (!/\p{L}/u.test(name)) return null
  return name
}
