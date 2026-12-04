import { describe, it, expect } from 'vitest'
import { isOwnerIdentity, ownerConfig } from './ownerBootstrap'

describe('ownerConfig', () => {
  it('normalises OWNER_EMAIL and trims OWNER_APPLE_SUB', () => {
    expect(ownerConfig({ OWNER_EMAIL: ' Yoyo@Example.COM ', OWNER_APPLE_SUB: ' 001.yoyo ' })).toEqual({
      email: 'yoyo@example.com',
      appleSub: '001.yoyo',
    })
  })

  it('treats unset and empty variables as no match at all', () => {
    expect(ownerConfig({})).toEqual({ email: null, appleSub: null })
    expect(ownerConfig({ OWNER_EMAIL: '  ', OWNER_APPLE_SUB: '' })).toEqual({ email: null, appleSub: null })
  })
})

describe('isOwnerIdentity', () => {
  const config = { email: 'yoyo@example.com', appleSub: '001.yoyo' }

  it('matches a verified email, whatever its case', () => {
    expect(isOwnerIdentity({ sub: 'other', emails: ['YOYO@example.com'] }, config)).toBe(true)
  })

  it('matches the Apple sub when the email is a relay', () => {
    expect(isOwnerIdentity({ sub: '001.yoyo', emails: ['x@privaterelay.appleid.com'] }, config)).toBe(true)
  })

  // U+212A KELVIN SIGN lower-cases to "k", so without this a different
  // address would fold onto OWNER_EMAIL (review of #147).
  it('never matches a non-ASCII email, even one that folds onto OWNER_EMAIL', () => {
    const kara = { email: 'kara@example.com', appleSub: null }
    expect('Kara@example.com'.toLowerCase()).toBe('kara@example.com')
    expect(isOwnerIdentity({ sub: 'other', emails: ['Kara@example.com'] }, kara)).toBe(false)
    expect(isOwnerIdentity({ sub: 'other', emails: ['kara@examplе.com'] }, kara)).toBe(false)
  })

  it('never matches when OWNER_EMAIL itself is not ASCII', () => {
    const config = ownerConfig({ OWNER_EMAIL: 'Kara@example.com' })
    expect(isOwnerIdentity({ sub: 'other', emails: ['kara@example.com'] }, config)).toBe(false)
  })

  it('matches nothing else', () => {
    expect(isOwnerIdentity({ sub: '001.nina', emails: ['nina@example.com', null] }, config)).toBe(false)
  })

  it('never matches an empty sub or email, set variables or not', () => {
    expect(isOwnerIdentity({ sub: '', emails: ['', null] }, config)).toBe(false)
    expect(isOwnerIdentity({ sub: '', emails: [''] }, { email: null, appleSub: null })).toBe(false)
  })
})
