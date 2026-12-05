import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

vi.mock('next/server', () => ({ connection: vi.fn(async () => {}) }))
vi.mock('next/headers', () => ({ headers: vi.fn(async () => new Headers({ 'x-forwarded-for': '203.0.113.9' })) }))
vi.mock('@/lib/settings', () => ({ getSettingsCached: vi.fn() }))
vi.mock('@/lib/invitePreview', () => ({ invitePreview: vi.fn() }))

import { getSettingsCached } from '@/lib/settings'
import { invitePreview } from '@/lib/invitePreview'
import InvitePage, { metadata } from './page'

const preview = vi.mocked(invitePreview)
const STORE = 'https://apps.apple.com/us/app/nail-spa/id1234567890'
const params = (code: string) => ({ params: Promise.resolve({ code }) })

beforeEach(() => {
  vi.mocked(getSettingsCached).mockResolvedValue({ studioName: 'Nail Spa', ownerName: 'Yoyo' } as never)
  vi.stubEnv('APP_STORE_URL', STORE)
})
afterEach(() => {
  vi.unstubAllEnvs()
  preview.mockReset()
})

describe('/i/[code] — invite link without the app (ux §4.1)', () => {
  it('a usable invite names the inviter by first name, from the preview only', async () => {
    preview.mockResolvedValue({ valid: true, inviterFirstName: 'Kara' })
    render(await InvitePage(params('DEVINVITE0000000000000')))

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Kara invited you to book with Yoyo.')
    expect(screen.getByText('After installing, tap your link again.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Download on the App Store' })).toHaveAttribute('href', STORE)
    expect(preview).toHaveBeenCalledWith('DEVINVITE0000000000000', '203.0.113.9', expect.any(Date))
  })

  it('a usable invite with no usable inviter name is a generic invitation, not a broken link', async () => {
    preview.mockResolvedValue({ valid: true })
    const { container } = render(await InvitePage(params('DEVINVITE0000000000000')))
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent("You're invited to book with Yoyo.")
    expect(screen.getByText('After installing, tap your link again.')).toBeInTheDocument()
    expect(container.textContent).not.toMatch(/isn't working|couldn't check/)
  })

  it('a link that can’t be used gets one neutral message that blames nobody (ADR 0037)', async () => {
    preview.mockResolvedValue({ valid: false })
    const { container } = render(await InvitePage(params('EXPIRED')))
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent("We couldn't check this invite right now.")
    expect(
      screen.getByText('Try again in a little while, or ask your friend to send it again.'),
    ).toBeInTheDocument()
    expect(container.textContent).not.toMatch(/Kara|invited you|isn't working/)
    // Still a way in: request to join in the app (ux §4.1).
    expect(screen.getByText(/secret phrase/)).toBeInTheDocument()
  })

  it('renders the same page for any two unusable codes', async () => {
    preview.mockResolvedValue({ valid: false })
    const a = render(await InvitePage(params('UNKNOWN0000'))).container.innerHTML
    const b = render(await InvitePage(params('REVOKED0000'))).container.innerHTML
    expect(a).toBe(b)
  })

  it('the code in the URL never reaches the App Store as a referrer', async () => {
    preview.mockResolvedValue({ valid: true, inviterFirstName: 'Kara' })
    render(await InvitePage(params('DEVINVITE0000000000000')))
    expect(screen.getByRole('link', { name: 'Download on the App Store' })).toHaveAttribute(
      'referrerpolicy',
      'no-referrer',
    )
    expect(metadata.referrer).toBe('no-referrer')
  })

  // ADR 0110: no web joining. Whatever the preview says, the only thing to do
  // here is get the app; there is nothing to fill in, submit or sign in to.
  it.each([
    ['a usable invite', { valid: true, inviterFirstName: 'Kara' }],
    ['an unusable one', { valid: false }],
  ] as const)('%s offers only "Get the app": no form, field, button or sign-in', async (_, result) => {
    preview.mockResolvedValue(result)
    const { container } = render(await InvitePage(params('DEVINVITE0000000000000')))
    expect(container.querySelector('form, input, textarea, button')).toBeNull()
    expect(screen.queryByRole('link', { name: /sign in|join|accept/i })).toBeNull()
    expect(screen.getByRole('link', { name: 'Download on the App Store' })).toBeInTheDocument()
    expect(container.textContent).not.toMatch(/google|android|by text|\bSMS\b/i)
  })
})
