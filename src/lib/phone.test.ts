import { describe, it, expect } from 'vitest'
import { maskPhone } from './phone'

describe('maskPhone', () => {
  it('shows only the last four digits of a US number', () => {
    expect(maskPhone('+15555550101')).toBe('•••-•••-0101')
  })

  it('shows only the last four digits of any other number', () => {
    expect(maskPhone('+447700900123')).toBe('••• 0123')
  })

  it('is null without a phone', () => {
    expect(maskPhone(null)).toBeNull()
    expect(maskPhone('')).toBeNull()
  })

  it('never reveals more than four digits of a short number', () => {
    const masked = maskPhone('+123')
    expect(masked?.replace(/\D/g, '').length ?? 0).toBeLessThanOrEqual(4)
    expect(masked).not.toContain('+')
  })
})
