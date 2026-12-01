import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'

vi.mock('next/server', () => ({ connection: vi.fn(async () => {}) }))
vi.mock('@/lib/settings', () => ({ getSettingsCached: vi.fn() }))

import { getSettingsCached } from '@/lib/settings'
import Home from './page'

const settings = vi.mocked(getSettingsCached)
const STORE = 'https://apps.apple.com/us/app/nail-spa/id1234567890'

beforeEach(() => {
  settings.mockResolvedValue({ studioName: 'Nail Spa', ownerName: 'Yoyo' } as never)
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('/ — the landing page (ADR 0091)', () => {
  it('leads with the one line from ux §3.2, the owner’s name from Settings', async () => {
    settings.mockResolvedValue({ studioName: 'Polish & Co', ownerName: 'Mei' } as never)
    render(await Home())
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Book with Mei — by invitation.')
    expect(screen.getAllByText('Polish & Co').length).toBeGreaterThan(0)
  })

  it('the download badge links to APP_STORE_URL once it is set', async () => {
    vi.stubEnv('APP_STORE_URL', STORE)
    render(await Home())
    const badge = screen.getByRole('link', { name: 'Download on the App Store' })
    expect(badge).toHaveAttribute('href', STORE)
    expect(screen.queryByText('Coming soon to the App Store')).toBeNull()
  })

  it('until then the badge is shown disabled with "Coming soon to the App Store"', async () => {
    vi.stubEnv('APP_STORE_URL', '')
    render(await Home())
    expect(screen.queryByRole('link', { name: /App Store/ })).toBeNull()
    expect(screen.getByText('Coming soon to the App Store')).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'Download on the App Store (coming soon)' })).toBeInTheDocument()
  })

  it('explains how it works in three steps, in order', async () => {
    render(await Home())
    const steps = within(screen.getByRole('region', { name: 'How it works' })).getAllByRole('listitem')
    expect(steps.map((s) => s.querySelector('h3')?.textContent)).toEqual([
      'A friend invites you',
      'Get the app',
      'Book your visit',
    ])
  })

  it('offers no web sign-in: everything happens in the app', async () => {
    render(await Home())
    expect(screen.queryByRole('button', { name: /sign in/i })).toBeNull()
    expect(screen.queryByRole('link', { name: /sign in/i })).toBeNull()
  })

  it('links the legal and support pages Apple needs public', async () => {
    render(await Home())
    const footer = screen.getByRole('contentinfo')
    expect(within(footer).getByRole('link', { name: 'Terms' })).toHaveAttribute('href', '/terms')
    expect(within(footer).getByRole('link', { name: 'Privacy' })).toHaveAttribute('href', '/privacy')
    expect(within(footer).getByRole('link', { name: 'Support' })).toHaveAttribute('href', '/support')
  })

  it('still renders with the default names when Settings cannot be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    settings.mockRejectedValue(new Error('database down'))
    render(await Home())
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Book with Yoyo — by invitation.')
    expect(screen.getAllByText('Nail Spa').length).toBeGreaterThan(0)
  })
})
