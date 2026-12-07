import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

vi.mock('next/server', () => ({ connection: vi.fn(async () => {}) }))
vi.mock('@/lib/settings', () => ({ getSettingsCached: vi.fn() }))

import { getSettingsCached } from '@/lib/settings'
import PrivacyPage from './page'
import { NEVER_COLLECTED } from './neverCollected'

// S13.1 (#53), brought up to date by ADR 0110 (iPhone, Sign in with Apple, no
// phone numbers, no SMS) and ADR 0111 (no AI): the policy has to say what the
// server really stores and who really processes it, and nothing it doesn't do.

beforeEach(() => {
  vi.mocked(getSettingsCached).mockResolvedValue({
    studioName: 'Yo Candy Nails',
    ownerName: 'Yoyo',
    studioTerms: 'Please arrive on time.',
    termsVersion: 2,
    secretPhrase: 'NEVER-SHOWN-PHRASE',
    address: '1 NEVER SHOWN St',
  } as never)
})

async function pageText(): Promise<string> {
  const { container } = render(await PrivacyPage())
  return (container.textContent ?? '').replace(/\s+/g, ' ')
}

/** The page with its one "what we don't do" section taken out. */
async function textOutsideDenials(): Promise<string> {
  let text = await pageText()
  for (const line of NEVER_COLLECTED) text = text.replace(line, '')
  return text
}

describe('/privacy (S13.1, #53)', () => {
  it('renders signed out, with one h1 and never the phrase or the address', async () => {
    const text = await pageText()
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    expect(text).not.toMatch(/NEVER-SHOWN|NEVER SHOWN/)
  })

  it('names the app, the developer, and no other company', async () => {
    const text = await pageText()
    expect(text).toMatch(/The Yo Candy Nails app is developed and operated by Thomas Gooch/)
    expect(text).not.toMatch(/botguild|\bLLC\b/i)
  })

  describe('what the server stores', () => {
    it('the name and email from Sign in with Apple, and the Apple user ID', async () => {
      const text = await pageText()
      expect(text).toMatch(/Sign in with Apple/)
      expect(text).toMatch(/your name/i)
      expect(text).toMatch(/private relay address/)
      expect(text).toMatch(/Apple user ID/)
    })

    it('the notification token for the iPhone', async () => {
      expect(await pageText()).toMatch(/notification token/i)
    })

    it('visits, payments and no-shows', async () => {
      const text = await pageText()
      expect(text).toMatch(/visits/)
      expect(text).toMatch(/paid/)
      expect(text).toMatch(/no-shows/)
    })

    it('messages with Yoyo, and the notices the app adds to that conversation', async () => {
      const text = await pageText()
      expect(text).toMatch(/messages with Yoyo/i)
      expect(text).toMatch(/notices the app adds/)
    })

    it('who invited whom, and the invites a member sends', async () => {
      const text = await pageText()
      expect(text).toMatch(/who invited you/i)
      expect(text).toMatch(/invites you send/)
    })

    it("a join request's name and the named members' answers, and a member's own answer when named", async () => {
      const text = await pageText()
      expect(text).toMatch(/ask to join/)
      expect(text).toMatch(/the two members you name/)
      expect(text).toMatch(/their answers/)
      expect(text).toMatch(/If someone names you/)
    })

    it("Yoyo's private notes, which only she sees", async () => {
      expect(await pageText()).toMatch(/Notes Yoyo writes about your visits, which only she sees/)
    })

    it('a report: which message, the reason, and when', async () => {
      expect(await pageText()).toMatch(/If you report a message/)
    })

    it('IP addresses, kept up to a day for rate limits', async () => {
      expect(await pageText()).toMatch(/IP address, for up to a day/)
    })
  })

  describe('who processes it: the real processors only', () => {
    it.each([
      ['Apple', /Apple: Sign in with Apple, and the Apple Push Notification service/],
      ['Vercel', /Vercel: hosts/],
      ['Neon', /Neon: hosts the database/],
      ['Resend', /Resend: sends the email a report creates to the developer/],
    ])('%s', async (_, line) => {
      expect(await pageText()).toMatch(line)
    })

    it('the report email never carries the message itself', async () => {
      expect(await pageText()).toMatch(/never the message itself/)
    })

    it('names no AI provider, no SMS provider and no analytics or ad network (ADR 0110, 0111)', async () => {
      const text = await pageText()
      expect(text).not.toMatch(/anthropic|claude|openai|chatgpt|gemini|twilio|google|firebase|analytics|admob|meta\b|facebook/i)
    })
  })

  describe('what it never does (ADR 0110, ADR 0111)', () => {
    it('says once, plainly: no phone number, no texts, no AI, no tracking, no ads', async () => {
      const text = await pageText()
      for (const line of NEVER_COLLECTED) expect(text).toContain(line)
      expect(NEVER_COLLECTED.join(' ')).toMatch(/phone number/)
      expect(NEVER_COLLECTED.join(' ')).toMatch(/text messages/)
      expect(NEVER_COLLECTED.join(' ')).toMatch(/\bAI\b/)
      expect(NEVER_COLLECTED.join(' ')).toMatch(/track/)
      expect(NEVER_COLLECTED.join(' ')).toMatch(/\bads\b/)
    })

    it('every sentence of that section is a denial', async () => {
      for (const line of NEVER_COLLECTED) expect(line).toMatch(/\b(don't|never|No|not)\b/)
    })

    // The old S13.1 scenario wanted "may be processed by an AI provider";
    // ADR 0111 removed the model, so the page must claim no such thing.
    it('outside that section, says nothing about phones, texts, SMS or AI', async () => {
      const text = await textOutsideDenials()
      expect(text).not.toMatch(/\bphone|mobile|\bnumber/i)
      expect(text).not.toMatch(/\bSMS\b|by text|a text\b|texts\b|text message/i)
      expect(text).not.toMatch(/\bAI\b|artificial intelligence|language model|machine learning/i)
      expect(text).not.toMatch(/AI provider/i)
    })

    it('never says Google or Android', async () => {
      expect(await pageText()).not.toMatch(/google|android/i)
    })
  })

  describe('where the address goes (ADR 0110)', () => {
    it('only in the app, from 5pm the day before until the end of the visit day, never in a notification', async () => {
      const text = await pageText()
      expect(text).toMatch(/address is shown only in the app/)
      expect(text).toMatch(/from 5pm the day before/)
      expect(text).toMatch(/until the end of the visit day/)
      expect(text).toMatch(/never put in a notification/)
    })
  })

  describe('deleting your account (ADR 0105, ADR 0116)', () => {
    it('can be done in the app, from Account or any screen before you are a member', async () => {
      const text = await pageText()
      expect(text).toMatch(/delete your account at any time in the app/i)
      expect(text).toMatch(/under Account/)
      expect(text).toMatch(/any screen you see before you're a member/)
    })

    it('says what goes and what stays without a name', async () => {
      const text = await pageText()
      expect(text).toMatch(/cancels your upcoming visits/)
      expect(text).toMatch(/deletes your name, email/)
      expect(text).toMatch(/with no name attached/)
    })

    it('asks Apple to revoke the Sign in with Apple grant', async () => {
      expect(await pageText()).toMatch(/ask Apple to revoke/)
    })

    it('says a removed person stays blocked by a one-way code of their Apple user ID and email', async () => {
      expect(await pageText()).toMatch(/one-way code of their Apple user ID and email/)
    })
  })

  it('links the support email for questions', async () => {
    render(await PrivacyPage())
    expect(screen.getByRole('link', { name: 'myhumblecoder@gmail.com' })).toHaveAttribute(
      'href',
      'mailto:myhumblecoder@gmail.com'
    )
  })
})
