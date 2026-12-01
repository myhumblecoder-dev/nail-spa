import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/db', () => ({ prisma: { invite: { findUnique: vi.fn() } } }))
vi.mock('@/lib/rateLimit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/rateLimit')>()),
  hit: vi.fn(),
}))

import { prisma } from '@/lib/db'
import { hit } from '@/lib/rateLimit'
import { hashCode } from '@/lib/codes'
import { invitePreview, previewOf } from './invitePreview'

const NOW = new Date('2026-12-01T12:00:00Z')
const LATER = new Date('2026-12-08T12:00:00Z')

const invite = (over: Partial<Parameters<typeof previewOf>[0] & object> = {}) => ({
  expiresAt: LATER,
  usedAt: null,
  revokedAt: null,
  inviter: { name: 'Kara Lee', status: 'ACTIVE' as const },
  ...over,
})

describe('previewOf: only {valid} and the inviter’s first name (ADR 0037)', () => {
  it('a usable invite gives the inviter’s first name and nothing else', () => {
    expect(previewOf(invite(), NOW)).toEqual({ valid: true, inviterFirstName: 'Kara' })
  })

  it.each([
    ['unknown', null],
    ['expired', invite({ expiresAt: NOW })],
    ['used', invite({ usedAt: NOW })],
    ['revoked', invite({ revokedAt: NOW })],
    ['from a removed member', invite({ inviter: { name: 'Rae', status: 'REMOVED' } })],
    ['from a deleted account', invite({ inviter: { name: null, status: 'DELETED' } })],
    ['from an inviter with no name', invite({ inviter: { name: '  ', status: 'ACTIVE' } })],
  ])('%s → exactly {valid:false}, the same object for every reason', (_, row) => {
    const out = previewOf(row, NOW)
    expect(out).toEqual({ valid: false })
    expect(Object.keys(out)).toEqual(['valid'])
  })
})

describe('invitePreview: looks the code up by its hash, rate-limited per IP', () => {
  const findUnique = vi.mocked(prisma.invite.findUnique)
  const hitMock = vi.mocked(hit)

  beforeEach(() => {
    vi.resetAllMocks()
    hitMock.mockResolvedValue({ allowed: true, count: 1, resetAt: LATER })
  })

  it('finds the invite by sha256 of the code, never the code itself', async () => {
    findUnique.mockResolvedValue(invite() as never)
    await expect(invitePreview('DEVINVITE0000000000000', '203.0.113.9', NOW)).resolves.toEqual({
      valid: true,
      inviterFirstName: 'Kara',
    })
    expect(findUnique.mock.calls[0][0].where).toEqual({ codeHash: hashCode('DEVINVITE0000000000000') })
    expect(hitMock).toHaveBeenCalledWith('invite-preview:ip:203.0.113.9', 30, 60 * 60 * 1000, NOW)
  })

  it('over 30 an hour from one IP, every code reads {valid:false} and nothing is looked up', async () => {
    hitMock.mockResolvedValue({ allowed: false, count: 31, resetAt: LATER })
    await expect(invitePreview('DEVINVITE0000000000000', '203.0.113.9', NOW)).resolves.toEqual({ valid: false })
    expect(findUnique).not.toHaveBeenCalled()
  })

  it('a code that cannot be one of ours is {valid:false} without a lookup', async () => {
    for (const code of ['', 'a b', 'x'.repeat(65), '../etc', 'DEVINVITE%00']) {
      await expect(invitePreview(code, '203.0.113.9', NOW)).resolves.toEqual({ valid: false })
    }
    expect(findUnique).not.toHaveBeenCalled()
  })
})
