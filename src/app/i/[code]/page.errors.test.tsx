import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

// The real wrapper and previewInvite run; the database is what fails.
vi.mock('next/server', () => ({ connection: vi.fn(async () => {}) }))
vi.mock('next/headers', () => ({ headers: vi.fn(async () => new Headers({ 'x-forwarded-for': '203.0.113.9' })) }))
vi.mock('@/lib/settings', () => ({ getSettingsCached: vi.fn() }))
vi.mock('@/lib/db', () => ({ prisma: { invite: { findUnique: vi.fn() } } }))
vi.mock('@/lib/rateLimit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/rateLimit')>()),
  hit: vi.fn(),
}))

import { getSettingsCached } from '@/lib/settings'
import { prisma } from '@/lib/db'
import { hit } from '@/lib/rateLimit'
import InvitePage from './page'

const params = (code: string) => ({ params: Promise.resolve({ code }) })
const LATER = new Date('2099-01-01T00:00:00Z')

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.mocked(getSettingsCached).mockResolvedValue({ studioName: 'Nail Spa', ownerName: 'Yoyo' } as never)
  vi.mocked(hit).mockResolvedValue({ allowed: true, count: 1, resetAt: LATER })
})
afterEach(() => vi.restoreAllMocks())

describe('/i/[code] when the database fails', () => {
  async function neutralPage() {
    return render(await InvitePage(params('DEVINVITE0000000000000'))).container.innerHTML
  }

  it('a failing rate-limit count renders the neutral page, not a 500', async () => {
    vi.mocked(hit).mockRejectedValue(new Error('connection refused'))
    const html = await neutralPage()
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent("We couldn't check this invite right now.")
    expect(html).not.toMatch(/Kara/)
  })

  it('a failing lookup renders the same page, byte for byte, as an unknown code', async () => {
    vi.mocked(prisma.invite.findUnique).mockRejectedValue(new Error('connection refused'))
    const failed = await neutralPage()
    vi.mocked(prisma.invite.findUnique).mockResolvedValue(null)
    const unknown = await neutralPage()
    expect(failed).toBe(unknown)
  })

  it('an invite whose inviter is named "evil-site.example/claim" never shows that name', async () => {
    vi.mocked(prisma.invite.findUnique).mockResolvedValue({
      expiresAt: LATER,
      usedAt: null,
      revokedAt: null,
      inviter: { name: 'evil-site.example/claim', status: 'ACTIVE' },
    } as never)
    const html = await neutralPage()
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent("You're invited to book with Yoyo.")
    expect(html).not.toMatch(/evil|isn't working|couldn't check/)
  })
})
