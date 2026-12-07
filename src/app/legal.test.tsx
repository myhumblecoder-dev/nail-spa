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

  // ADR 0110: iPhone and Sign in with Apple only, no phone numbers, no texts.
  // ADR 0111: no AI. /privacy says so once, in its own section, so its version
  // of this check is in privacy/page.test.tsx (S13.1).
  it.each([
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

  it('/privacy says the address is shown in the app from 5pm the day before, never in a notification (ADR 0110)', async () => {
    const { container } = render(await PrivacyPage())
    const text = container.textContent ?? ''
    expect(text).toMatch(/address is shown only in the app/)
    expect(text).toMatch(/from 5pm the day before/)
    expect(text).toMatch(/never put in a notification/)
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

  // App Store guideline 1.2: terms that say objectionable content isn't
  // allowed, a way to report it, and someone who acts on reports (ADR 0113,
  // 0115). Report is in a message's menu; the developer reads every report.
  it('/terms says abusive or objectionable messages are not allowed, can be reported, and can lead to removal', async () => {
    const { container } = render(await TermsPage())
    const text = container.textContent ?? ''
    expect(text).toMatch(/No abusive, threatening or objectionable messages/)
    expect(text).toMatch(/report any message/)
    expect(text).toMatch(/within a day/)
    expect(text).toMatch(/removed/)
  })

  it('/support says how to report a message and who reads the report', async () => {
    const { container } = render(await SupportPage())
    const text = (container.textContent ?? '').replace(/\s+/g, ' ')
    expect(text).toMatch(/Touch and hold the message and choose Report/)
    expect(text).toMatch(/The developer looks at every report within a day/)
  })

  // ADR 0116: Delete account is on Account and on every screen without tabs.
  it('/support says Delete account is also on every screen before you are a member, and that Apple access is revoked', async () => {
    const { container } = render(await SupportPage())
    const text = (container.textContent ?? '').replace(/\s+/g, ' ')
    expect(text).toMatch(/open Account and choose Delete account/)
    expect(text).toMatch(/any screen you see before you're a member/)
    expect(text).toMatch(/asks Apple to revoke/)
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
