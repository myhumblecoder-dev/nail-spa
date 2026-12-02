// Common English first-name variants, so "Katie" finds Katherine and "Jen"
// finds Jennifer (ADR 0048's follow-up, ADR 0087). Each group lists names that
// may stand for one another. A name may sit in more than one group ("chris",
// "sam"): two names are equivalent when they share any group, which can only
// widen a tie, never pick between members.
//
// Keep it short and boring: a missing variant only means the requester's
// name falls back to fuzzy matching or shows as "No member found" on Yoyo's
// card. A wrong variant would ask the wrong member.
const GROUPS: string[][] = [
  ['katherine', 'catherine', 'kathryn', 'kat', 'kate', 'katie', 'kathy', 'cathy', 'kitty'],
  ['jennifer', 'jen', 'jenn', 'jenny'],
  ['elizabeth', 'liz', 'lizzie', 'beth', 'betty', 'eliza', 'libby'],
  ['margaret', 'maggie', 'meg', 'peggy'],
  ['rebecca', 'becca', 'becky'],
  ['christina', 'christine', 'chris', 'tina', 'christy'],
  ['alexandra', 'alex', 'lexi', 'sasha'],
  ['samantha', 'sam', 'sammy'],
  ['victoria', 'vicky', 'tori'],
  ['jessica', 'jess', 'jessie'],
  ['stephanie', 'steph'],
  ['patricia', 'pat', 'patty', 'trish'],
  ['deborah', 'deb', 'debbie'],
  ['susan', 'sue', 'suzy'],
  ['amanda', 'mandy'],
  ['abigail', 'abby'],
  ['gabrielle', 'gabriela', 'gabby', 'gabi'],
  ['natalie', 'nat'],
  ['nicole', 'nikki'],
  ['kimberly', 'kim'],
  ['allison', 'alison', 'ali', 'allie'],
  ['madeline', 'madison', 'maddie'],
  ['olivia', 'liv'],
  ['isabella', 'isabel', 'bella', 'izzy'],
  ['anthony', 'tony'],
  ['robert', 'rob', 'bob', 'bobby'],
  ['william', 'will', 'bill', 'billy', 'liam'],
  ['james', 'jim', 'jimmy', 'jamie'],
  ['michael', 'mike', 'mikey'],
  ['christopher', 'chris'],
  ['daniel', 'dan', 'danny'],
  ['matthew', 'matt'],
  ['joseph', 'joe', 'joey'],
  ['thomas', 'tom', 'tommy'],
  ['david', 'dave'],
  ['benjamin', 'ben'],
  ['nicholas', 'nick'],
  ['jonathan', 'jon'],
  ['andrew', 'andy', 'drew'],
  ['edward', 'ed', 'eddie', 'ted'],
  ['samuel', 'sam'],
]

const groupsOf = new Map<string, Set<number>>()
GROUPS.forEach((names, i) => {
  for (const name of names) {
    const set = groupsOf.get(name) ?? new Set<number>()
    set.add(i)
    groupsOf.set(name, set)
  }
})

/** Same lower-cased first name, or two names from one nickname group. */
export function sameFirstName(a: string, b: string): boolean {
  if (a === b) return true
  const ga = groupsOf.get(a)
  const gb = groupsOf.get(b)
  if (!ga || !gb) return false
  for (const g of ga) if (gb.has(g)) return true
  return false
}
