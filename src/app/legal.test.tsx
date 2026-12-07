import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

vi.mock('next/server', () => ({ connection: vi.fn(async () => {}) }))
vi.mock('@/lib/settings', () => ({ getSettingsCached: vi.fn() }))

// The support address is one constant the owner hasn't chosen yet; a getter
// lets a test see the page both before and after it is set.
const contact = vi.hoisted(() => ({ email: undefined as string | null | undefined }))
vi.mock('@/lib/contact', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/contact')>()
  return {
    ...actual,
    get SUPPORT_EMAIL() {
      return contact.email === undefined ? actual.SUPPORT_EMAIL : contact.email
    },
  }
})

import { getSettingsCached } from '@/lib/settings'
import PrivacyPage from './privacy/page'
import TermsPage from './terms/page'
import SupportPage from './support/page'

beforeEach(() => {
  contact.email = undefined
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

  // The app's privacy manifest declares Physical Address (ADR 0118): the page
  // must say the same, or App Review sees two disclosures that disagree.
  it('/privacy lists the studio address and Venmo handle the owner enters among what we keep', async () => {
    render(await PrivacyPage())
    const kept = screen.getByRole('heading', { name: 'What we keep' }).parentElement?.textContent ?? ''
    expect(kept).toMatch(/Yoyo's studio address and Venmo handle, kept on her account/)
    expect(kept).toMatch(/address is shown to a client with a confirmed visit only in that visit's window/)
  })

  it('/privacy says the address shows until the end of the visit day, not "that day"', async () => {
    const { container } = render(await PrivacyPage())
    const text = container.textContent ?? ''
    expect(text).toMatch(/until the end of the visit day/)
    expect(text).not.toMatch(/end of that day/)
  })

  // Owner decision, 2026-12-05: the developer is Thomas Gooch (his individual
  // Apple Developer membership is the App Store seller); no other company is named.
  it.each([
    ['Privacy', PrivacyPage],
    ['Terms', TermsPage],
    ['Support', SupportPage],
  ] as const)('%s names Thomas Gooch as the developer and operator, and no unrelated company', async (_, Page) => {
    const { container } = render(await Page())
    const text = container.textContent ?? ''
    expect(text).toMatch(/developed and operated by Thomas Gooch/)
    expect(text).not.toMatch(/botguild/i)
  })

  it('/support marks the contact as a placeholder while no support email is set', async () => {
    contact.email = null
    const { container } = render(await SupportPage())
    expect(container.textContent).toMatch(/\[Placeholder\] A support email address will be listed here before launch/)
    expect(screen.queryByRole('link', { name: /@/ })).toBeNull()
  })

  it('/support, as shipped, links the owner’s chosen support email and shows no contact placeholder', async () => {
    const { container } = render(await SupportPage())
    expect(screen.getByRole('link', { name: 'myhumblecoder@gmail.com' })).toHaveAttribute(
      'href',
      'mailto:myhumblecoder@gmail.com',
    )
    expect(container.textContent).not.toMatch(/\[Placeholder\]/)
  })

  it('/support links the support email once it is set in src/lib/contact.ts', async () => {
    contact.email = 'help@example.com'
    const { container } = render(await SupportPage())
    expect(screen.getByRole('link', { name: 'help@example.com' })).toHaveAttribute('href', 'mailto:help@example.com')
    expect(container.textContent).not.toMatch(/\[Placeholder\]/)
  })
})
