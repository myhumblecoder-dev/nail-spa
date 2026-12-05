import { describe, expect, it } from 'vitest'
import { DEVELOPER, SUPPORT_EMAIL } from './contact'

describe('contact', () => {
  it('names Thomas Gooch as the developer (owner decision, 2026-12-05)', () => {
    expect(DEVELOPER).toBe('Thomas Gooch')
  })

  it('has no support email until the owner chooses one, so the support page shows a marked placeholder', () => {
    // When the owner picks an address, set it in contact.ts and change this
    // expectation; architecture §8.5's launch runbook lists it as a launch step.
    expect(SUPPORT_EMAIL).toBeNull()
  })
})
