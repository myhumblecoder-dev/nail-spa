import { beforeEach, describe, expect, it, vi } from 'vitest'

// The real previewInvite (src/lib/invites.ts) runs; only the database and the
// rate-limit counter are faked.
vi.mock('@/lib/db', () => ({ prisma: { invite: { findUnique: vi.fn() } } }))
vi.mock('@/lib/rateLimit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/rateLimit')>()),
  hit: vi.fn(),
}))

import { prisma } from '@/lib/db'
import { hit, INVITE_PREVIEW_LIMIT } from '@/lib/rateLimit'
import { hashCode } from '@/lib/codes'
import { invitePreview } from './invitePreview'

const NOW = new Date('2026-12-01T12:00:00Z')
const LATER = new Date('2026-12-08T12:00:00Z')
const CODE = 'DEVINVITE0000000000000'
const IP = '203.0.113.9'

const invite = (name: string | null, over: object = {}) => ({
  expiresAt: LATER,
  usedAt: null,
  revokedAt: null,
  inviter: { name, status: 'ACTIVE' },
  ...over,
})

const findUnique = vi.mocked(prisma.invite.findUnique)
const hitMock = vi.mocked(hit)

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  hitMock.mockResolvedValue({ allowed: true, count: 1, resetAt: LATER })
})

describe('invitePreview: the /i/[code] page’s wrapper around invites.previewInvite', () => {
  it('a usable invite gives the inviter’s first name, looked up by the code’s hash', async () => {
    findUnique.mockResolvedValue(invite('Kara Lee') as never)
    await expect(invitePreview(CODE, IP, NOW)).resolves.toEqual({ valid: true, inviterFirstName: 'Kara' })
    expect(findUnique.mock.calls[0][0].where).toEqual({ codeHash: hashCode(CODE) })
  })

  it('counts in the one invite-preview:ip bucket the API uses, 30 an hour', async () => {
    findUnique.mockResolvedValue(invite('Kara Lee') as never)
    await invitePreview(CODE, IP, NOW)
    expect(INVITE_PREVIEW_LIMIT.limit).toBe(30)
    expect(hitMock).toHaveBeenCalledWith('invite-preview:ip:203.0.113.9', 30, 60 * 60 * 1000, NOW)
  })

  it('a usable invite whose inviter name fails the person-name rule is valid with no name', async () => {
    findUnique.mockResolvedValue(invite('evil-site.example/claim') as never)
    await expect(invitePreview(CODE, IP, NOW)).resolves.toEqual({ valid: true })
  })

  it('an expired invite is {valid:false}', async () => {
    findUnique.mockResolvedValue(invite('Kara Lee', { expiresAt: NOW }) as never)
    await expect(invitePreview(CODE, IP, NOW)).resolves.toEqual({ valid: false })
  })

  it('over 30 an hour from one IP, every code reads {valid:false} and nothing is looked up', async () => {
    hitMock.mockResolvedValue({ allowed: false, count: 31, resetAt: LATER })
    await expect(invitePreview(CODE, IP, NOW)).resolves.toEqual({ valid: false })
    expect(findUnique).not.toHaveBeenCalled()
  })

  it('a code that cannot be one of ours is {valid:false} without counting or a lookup', async () => {
    for (const code of ['', 'a b', 'x'.repeat(65), '../etc', 'DEVINVITE%00']) {
      await expect(invitePreview(code, IP, NOW)).resolves.toEqual({ valid: false })
    }
    expect(hitMock).not.toHaveBeenCalled()
    expect(findUnique).not.toHaveBeenCalled()
  })

  it('a database error in the rate-limit count is {valid:false}, not a thrown error', async () => {
    hitMock.mockRejectedValue(new Error('connection refused'))
    await expect(invitePreview(CODE, IP, NOW)).resolves.toEqual({ valid: false })
  })

  it('a database error in the lookup is {valid:false}, not a thrown error', async () => {
    findUnique.mockRejectedValue(new Error('connection refused'))
    await expect(invitePreview(CODE, IP, NOW)).resolves.toEqual({ valid: false })
  })
})
