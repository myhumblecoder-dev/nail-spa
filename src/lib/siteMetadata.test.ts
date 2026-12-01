import { describe, expect, it } from 'vitest'
import { studioMetadata } from './siteMetadata'

describe('studioMetadata', () => {
  it('titles every page with the studio name from Settings', () => {
    expect(studioMetadata('Nail Spa').title).toEqual({ default: 'Nail Spa', template: '%s · Nail Spa' })
  })

  it('follows a renamed studio', () => {
    expect(studioMetadata('Yoyo Nails').title).toEqual({ default: 'Yoyo Nails', template: '%s · Yoyo Nails' })
  })

  it('keeps the invite-only site out of search results', () => {
    expect(studioMetadata('Nail Spa').robots).toEqual({ index: false, follow: false })
  })
})
