import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

vi.mock('next/server', () => ({ connection: vi.fn(async () => {}) }))
vi.mock('@/lib/settings', () => ({ getSettingsCached: vi.fn() }))

import { getSettingsCached } from '@/lib/settings'
import PrivacyPage from './privacy/page'
import TermsPage from './terms/page'
import SupportPage from './support/page'

beforeEach(() => {
  vi.mocked(getSettingsCached).mockResolvedValue({
    studioName: 'Nail Spa',
    ownerName: 'Yoyo',
    studioTerms: 'Please arrive on time.',
    termsVersion: 2,
    secretPhrase: 'NEVER-SHOWN-PHRASE',
    address: '1 NEVER SHOWN St',
  } as never)
})

describe('/privacy, /terms, /support — public pages Apple requires', () => {
  it.each([
    ['Privacy', PrivacyPage],
    ['Terms', TermsPage],
    ['Support', SupportPage],
  ] as const)('%s has one h1, is clearly a placeholder, and never shows the phrase or address', async (_, Page) => {
    const { container } = render(await Page())
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    expect(screen.getByText(/^Placeholder/)).toBeInTheDocument()
    expect(container.textContent).not.toMatch(/NEVER/)
  })

  it('/terms shows the studio terms members accept in the app, with their version', async () => {
    render(await TermsPage())
    expect(screen.getByText('Please arrive on time.')).toBeInTheDocument()
    expect(screen.getByText(/version 2/i)).toBeInTheDocument()
  })

  it('/privacy no longer says an AI provider processes anything: there is none (ADR 0111)', async () => {
    const { container } = render(await PrivacyPage())
    expect(container.textContent).not.toMatch(/\bAI\b|artificial intelligence/i)
  })

  // ADR 0110: iPhone and Sign in with Apple only, no phone numbers, no texts.
  // ADR 0111: no AI.
  it.each([
    ['Privacy', PrivacyPage],
    ['Terms', TermsPage],
    ['Support', SupportPage],
  ] as const)('%s never mentions Google, Android, phone numbers, texts or AI', async (_, Page) => {
    const { container } = render(await Page())
    const text = container.textContent ?? ''
    expect(text).not.toMatch(/google|android/i)
    expect(text).not.toMatch(/\bphone|mobile|\bnumber/i)
    expect(text).not.toMatch(/\bSMS\b|by text|a text\b|texts\b|text message/i)
    expect(text).not.toMatch(/\bAI\b|artificial intelligence/i)
  })

  it('/privacy names Sign in with Apple as the only account', async () => {
    const { container } = render(await PrivacyPage())
    expect(container.textContent).toMatch(/Apple account you sign in with/)
  })

  it('/privacy says the address is shown in the app from 5pm the day before, never in a notification (ADR 0110)', async () => {
    const { container } = render(await PrivacyPage())
    const text = container.textContent ?? ''
    expect(text).toMatch(/address is shown only in the app/)
    expect(text).toMatch(/from 5pm the day before/)
    expect(text).toMatch(/never put in a notification/)
  })
})
