import { describe, it, expect } from 'vitest'
import { sameFirstName } from './nicknames'

describe('sameFirstName', () => {
  it('treats a name as itself', () => {
    expect(sameFirstName('kara', 'kara')).toBe(true)
  })

  it('links a nickname to its full name, both ways', () => {
    expect(sameFirstName('jen', 'jennifer')).toBe(true)
    expect(sameFirstName('katherine', 'katie')).toBe(true)
  })

  it('links two nicknames of one name', () => {
    expect(sameFirstName('kat', 'kate')).toBe(true)
  })

  it('a name in two groups links to both', () => {
    expect(sameFirstName('chris', 'christina')).toBe(true)
    expect(sameFirstName('chris', 'christopher')).toBe(true)
    expect(sameFirstName('christina', 'christopher')).toBe(false)
  })

  it('unrelated or unknown names do not link', () => {
    expect(sameFirstName('kara', 'katherine')).toBe(false)
    expect(sameFirstName('kara', 'karra')).toBe(false)
  })
})
