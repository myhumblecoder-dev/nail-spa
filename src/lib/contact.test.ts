import { describe, expect, it } from 'vitest'
import { DEVELOPER, SUPPORT_EMAIL } from './contact'

describe('contact', () => {
  it('names Thomas Gooch as the developer (owner decision, 2026-12-05)', () => {
    expect(DEVELOPER).toBe('Thomas Gooch')
  })

  it('uses the support address the owner chose (2026-12-05); App Store Connect must list the same one', () => {
    // Pinned so a change is deliberate: the same address is the support
    // contact in App Store Connect (architecture §8.5, launch runbook step 4).
    expect(SUPPORT_EMAIL).toBe('myhumblecoder@gmail.com')
  })
})
