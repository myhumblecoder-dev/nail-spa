import { describe, expect, it } from 'vitest'
import { DEFAULT_STUDIO_NAME, studioMetadata } from './siteMetadata'

describe('DEFAULT_STUDIO_NAME', () => {
  // The public name (owner decision, 2026-12-05): what the site shows when
  // Settings can't be read.
  it('is the public name, Yo Candy Nails', () => {
    expect(DEFAULT_STUDIO_NAME).toBe('Yo Candy Nails')
  })
})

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
