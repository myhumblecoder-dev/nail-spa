import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createHmac } from 'node:crypto'
import { identityHmac, candidatesFor, findBlocked } from './blocklist'
import { isBlocked } from './membership'
import { prisma } from '@/lib/db'

vi.mock('@/lib/db', () => ({
  prisma: { blockedIdentity: { findMany: vi.fn() } },
}))

const mockPrisma = vi.mocked(prisma, true)
const hmac = (key: string, value: string) => createHmac('sha256', key).update(value, 'utf8').digest('hex')

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv('IDENTITY_HMAC_KEY', 'test-identity-key')
})
afterEach(() => {
  vi.unstubAllEnvs()
})

describe('identityHmac', () => {
  it('is HMAC-SHA256 hex of the normalised phone under IDENTITY_HMAC_KEY', () => {
    expect(identityHmac('phone', '+15555550105')).toBe(hmac('test-identity-key', '+15555550105'))
    // Every way of writing the same number blocks the same number.
    expect(identityHmac('phone', '(555) 555-0105')).toBe(identityHmac('phone', '+15555550105'))
    expect(identityHmac('phone', '1 555 555 0105')).toBe(identityHmac('phone', '+15555550105'))
  })

  it('normalises email case and surrounding space', () => {
    expect(identityHmac('email', '  Rae@Example.com ')).toBe(hmac('test-identity-key', 'rae@example.com'))
  })

  it('takes a provider sub as given: it is opaque and case-sensitive', () => {
    expect(identityHmac('apple', ' 001234.abcDEF ')).toBe(hmac('test-identity-key', ' 001234.abcDEF '))
    expect(identityHmac('apple', 'Sub1')).not.toBe(identityHmac('apple', 'sub1'))
  })

  it('depends on the key, so a database read alone cannot reverse a phone', () => {
    const before = identityHmac('phone', '+15555550105')
    vi.stubEnv('IDENTITY_HMAC_KEY', 'another-key')
    expect(identityHmac('phone', '+15555550105')).not.toBe(before)
  })

  it('refuses to hash without a key rather than store a guessable value', () => {
    vi.stubEnv('IDENTITY_HMAC_KEY', '')
    expect(() => identityHmac('phone', '+15555550105')).toThrow(/IDENTITY_HMAC_KEY/)
  })

  it('refuses a phone that does not normalise', () => {
    expect(() => identityHmac('phone', '12')).toThrow(/phone/)
  })
})

describe('candidatesFor', () => {
  it('turns every identity a person presents into a {kind, valueHmac} pair', () => {
    expect(
      candidatesFor({
        phone: '555-555-0105',
        emails: ['rae@example.com', 'RAE@example.com ', 'relay@privaterelay.appleid.com'],
        apple: 'apple-sub',
      }),
    ).toEqual([
      { kind: 'phone', valueHmac: hmac('test-identity-key', '+15555550105') },
      // Duplicates after normalising are dropped.
      { kind: 'email', valueHmac: hmac('test-identity-key', 'rae@example.com') },
      { kind: 'email', valueHmac: hmac('test-identity-key', 'relay@privaterelay.appleid.com') },
      { kind: 'apple', valueHmac: hmac('test-identity-key', 'apple-sub') },
    ])
  })

  // Sign in with Apple is the only provider (ADR 0110). A caller still
  // passing a google sub (an old account row) must not produce a candidate.
  it('ignores a google sub', () => {
    expect(candidatesFor({ google: 'google-sub' } as never)).toEqual([])
  })

  it('skips what is missing, blank or not a phone number', () => {
    expect(candidatesFor({})).toEqual([])
    expect(candidatesFor({ phone: 'n/a', emails: ['', '  '], apple: null })).toEqual([])
  })

  it('feeds membership.isBlocked, which never sees plaintext', () => {
    const blocked = candidatesFor({ phone: '+15555550105' })
    expect(isBlocked(candidatesFor({ phone: '(555) 555-0105', apple: 'new-sub' }), blocked)).toBe(true)
    expect(isBlocked(candidatesFor({ phone: '+15555550106' }), blocked)).toBe(false)
  })
})

describe('findBlocked', () => {
  it('looks up only the presented pairs and returns the matching ones', async () => {
    const candidates = candidatesFor({ phone: '+15555550105', emails: ['rae@example.com'] })
    mockPrisma.blockedIdentity.findMany.mockResolvedValue([candidates[0]] as never)

    await expect(findBlocked(candidates)).resolves.toEqual([candidates[0]])
    expect(mockPrisma.blockedIdentity.findMany).toHaveBeenCalledWith({
      where: { OR: candidates.map(({ kind, valueHmac }) => ({ kind, valueHmac })) },
      select: { kind: true, valueHmac: true },
    })
  })

  it('does not query for nothing', async () => {
    await expect(findBlocked([])).resolves.toEqual([])
    expect(mockPrisma.blockedIdentity.findMany).not.toHaveBeenCalled()
  })
})
