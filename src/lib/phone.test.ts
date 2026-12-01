import { describe, it, expect, vi, beforeEach } from 'vitest'
import { maskPhone, usPhone, personName, codeShaped, phoneStartLimits, phoneCheckLimits, withinLimits } from './phone'
import { hit } from '@/lib/rateLimit'

vi.mock('@/lib/rateLimit', () => ({ hit: vi.fn() }))
const mockHit = vi.mocked(hit)

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR

beforeEach(() => {
  vi.resetAllMocks()
})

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

describe('usPhone', () => {
  it('accepts US numbers however they are typed and returns E.164', () => {
    expect(usPhone('+15555550104')).toBe('+15555550104')
    expect(usPhone('555 555 0104')).toBe('+15555550104')
    expect(usPhone('(555) 555-0104')).toBe('+15555550104')
    expect(usPhone('1-555-555-0104')).toBe('+15555550104')
  })

  it('refuses numbers outside the US (v1 is US only, ADR 0033)', () => {
    expect(usPhone('+447700900123')).toBeNull()
    expect(usPhone('+33612345678')).toBeNull()
  })

  it('refuses anything that is not a phone number', () => {
    for (const bad of ['', '123', 'hello', '+1555', '555-555-01045', null, undefined, 42, {}]) {
      expect(usPhone(bad)).toBeNull()
    }
  })
})

describe('personName', () => {
  it('trims and collapses whitespace', () => {
    expect(personName('  Nina   Park ')).toBe('Nina Park')
  })

  it('accepts 1 to 60 characters', () => {
    expect(personName('N')).toBe('N')
    expect(personName('a'.repeat(60))).toBe('a'.repeat(60))
  })

  it('refuses empty, blank, over-long and non-string names', () => {
    for (const bad of ['', '   ', 'a'.repeat(61), null, undefined, 7]) {
      expect(personName(bad)).toBeNull()
    }
  })
  // The phone-step name is the inviter's name in invite texts, so it follows
  // the shared rule for anything quoted in a text (src/lib/personName.ts).
  it('refuses names that could rewrite a text: links, digits, line breaks', () => {
    for (const bad of [
      'Kara. Your account is locked, verify at evil.example',
      'Kara\nReply STOP? Call 555 555 0199',
      'Visit https://x.co',
      'Kara 2',
      'Kara: urgent',
    ]) {
      expect(personName(bad)).toBeNull()
    }
  })

  it("still accepts real names with apostrophes, hyphens, marks and initials", () => {
    for (const ok of ["Siobhán O'Neil", 'Anne-Marie', 'Kara L.', 'José']) {
      expect(personName(ok)).toBe(ok)
    }
  })
})

describe('codeShaped', () => {
  it('accepts 4 to 10 digits (Twilio Verify code lengths)', () => {
    expect(codeShaped('000000')).toBe(true)
    expect(codeShaped('1234')).toBe(true)
    expect(codeShaped('1234567890')).toBe(true)
  })

  it('refuses anything else', () => {
    for (const bad of ['', '123', '12345678901', '12a456', ' 000000', null, 0]) {
      expect(codeShaped(bad)).toBe(false)
    }
  })
})

describe('phone limits (architecture §8.1)', () => {
  it('limits sends per user (5/hour, 10/day), per number (3 per 10 minutes) and per IP (20/day)', () => {
    expect(phoneStartLimits({ userId: 'u1', phoneHmac: 'h1', ip: '1.2.3.4' })).toEqual([
      { key: 'phone-start:user:u1:hour', limit: 5, windowMs: HOUR },
      { key: 'phone-start:user:u1:day', limit: 10, windowMs: DAY },
      { key: 'phone-start:phone:h1', limit: 3, windowMs: 10 * 60 * 1000 },
      { key: 'phone-start:ip:1.2.3.4', limit: 20, windowMs: DAY },
    ])
  })

  it('limits code attempts per user and number (a code lives 10 minutes) and per IP', () => {
    expect(phoneCheckLimits({ userId: 'u1', phoneHmac: 'h1', ip: '1.2.3.4' })).toEqual([
      { key: 'phone-check:user:u1:phone:h1', limit: 5, windowMs: 10 * 60 * 1000 },
      { key: 'phone-check:ip:1.2.3.4', limit: 50, windowMs: DAY },
    ])
  })

  // ADR 0086: a bucket keyed by the number alone is one anybody can fill. A
  // stranger who fills it locks the real owner out, so it may last at most one
  // code's life, and guesses are never counted by number alone.
  it('never lets a stranger lock a number for longer than ten minutes', () => {
    const ids = { userId: 'attacker', phoneHmac: 'victim', ip: '6.6.6.6' }
    const byNumberOnly = [...phoneStartLimits(ids), ...phoneCheckLimits(ids)].filter(
      (l) => l.key.includes('victim') && !l.key.includes('attacker')
    )
    expect(byNumberOnly.map((l) => l.key)).toEqual(['phone-start:phone:victim'])
    for (const l of byNumberOnly) expect(l.windowMs).toBeLessThanOrEqual(10 * 60 * 1000)
  })
})

describe('withinLimits', () => {
  const at = new Date('2026-12-01T15:00:00Z')
  const limits = [
    { key: 'a', limit: 1, windowMs: HOUR },
    { key: 'b', limit: 1, windowMs: DAY },
  ]

  it('is true when every limit allows the hit', async () => {
    mockHit.mockResolvedValue({ allowed: true, count: 1, resetAt: at })
    await expect(withinLimits(limits, at)).resolves.toBe(true)
  })

  it('counts every key even when an earlier one is already over, so no bucket is skipped', async () => {
    mockHit.mockResolvedValueOnce({ allowed: false, count: 2, resetAt: at })
    mockHit.mockResolvedValueOnce({ allowed: true, count: 1, resetAt: at })
    await expect(withinLimits(limits, at)).resolves.toBe(false)
    expect(mockHit).toHaveBeenCalledTimes(2)
    expect(mockHit).toHaveBeenCalledWith('a', 1, HOUR, at)
    expect(mockHit).toHaveBeenCalledWith('b', 1, DAY, at)
  })
})
