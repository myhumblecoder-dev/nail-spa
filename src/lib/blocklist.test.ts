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
  it('is HMAC-SHA256 hex of the normalised email under IDENTITY_HMAC_KEY, normalising case and surrounding space', () => {
    expect(identityHmac('email', '  Rae@Example.com ')).toBe(hmac('test-identity-key', 'rae@example.com'))
  })

  it('takes a provider sub as given: it is opaque and case-sensitive', () => {
    expect(identityHmac('apple', ' 001234.abcDEF ')).toBe(hmac('test-identity-key', ' 001234.abcDEF '))
    expect(identityHmac('apple', 'Sub1')).not.toBe(identityHmac('apple', 'sub1'))
  })

  it('depends on the key, so a database read alone cannot reverse an email', () => {
    const before = identityHmac('email', 'rae@example.com')
    vi.stubEnv('IDENTITY_HMAC_KEY', 'another-key')
    expect(identityHmac('email', 'rae@example.com')).not.toBe(before)
  })

  it('refuses to hash without a key rather than store a guessable value', () => {
    vi.stubEnv('IDENTITY_HMAC_KEY', '')
    expect(() => identityHmac('email', 'rae@example.com')).toThrow(/IDENTITY_HMAC_KEY/)
  })

  it('refuses an empty value', () => {
    expect(() => identityHmac('email', '   ')).toThrow(/email/)
    expect(() => identityHmac('apple', '')).toThrow(/apple/)
  })

  // Blocking covers the Apple sub and the email only (ADR 0110): there is no
  // phone kind to hash, so no new phone row can ever be written.
  it('has no phone kind', () => {
    expect(() => identityHmac('phone' as never, '+15555550105')).toThrow()
  })
})

describe('candidatesFor', () => {
  it('turns every identity a person presents into a {kind, valueHmac} pair', () => {
    expect(
      candidatesFor({
        emails: ['rae@example.com', 'RAE@example.com ', 'relay@privaterelay.appleid.com'],
        apple: 'apple-sub',
      }),
    ).toEqual([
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

  // No phones (ADR 0110): a caller passing one (a legacy row) gets no
  // candidate, so old phone rows stay inert and no new one is ever matched.
  it('ignores a phone', () => {
    expect(candidatesFor({ phone: '+15555550105' } as never)).toEqual([])
  })

  it('skips what is missing or blank', () => {
    expect(candidatesFor({})).toEqual([])
    expect(candidatesFor({ emails: ['', '  ', null, undefined], apple: null })).toEqual([])
  })

  it('feeds membership.isBlocked, which never sees plaintext', () => {
    const blocked = candidatesFor({ emails: ['rae@example.com'] })
    expect(isBlocked(candidatesFor({ emails: [' RAE@example.com'], apple: 'new-sub' }), blocked)).toBe(true)
    expect(isBlocked(candidatesFor({ emails: ['other@example.com'], apple: 'new-sub' }), blocked)).toBe(false)
  })
})

describe('findBlocked', () => {
  it('looks up only the presented pairs and returns the matching ones', async () => {
    const candidates = candidatesFor({ emails: ['rae@example.com'], apple: 'apple-sub-rae' })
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
