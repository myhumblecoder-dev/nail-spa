import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

vi.mock('next/server', () => ({ connection: vi.fn(async () => {}) }))
vi.mock('@/lib/settings', () => ({ getSettingsCached: vi.fn() }))
vi.mock('@/lib/db', () => ({
  prisma: new Proxy(
    {},
    {
      get: () => {
        throw new Error('no database reads here')
      },
    },
  ),
}))

import { getSettingsCached } from '@/lib/settings'
import ConfirmationPage, { metadata } from './page'

beforeEach(() => {
  vi.mocked(getSettingsCached).mockResolvedValue({ studioName: 'Nail Spa', ownerName: 'Yoyo' } as never)
  vi.stubEnv('APP_STORE_URL', '')
})
afterEach(() => vi.unstubAllEnvs())

describe('/m/[id] — member confirmation link without the app', () => {
  it('says only to open it in the app; the id is never looked up (ux §4.3)', async () => {
    const { container } = render(await ConfirmationPage())
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Open this in the Nail Spa app')
    expect(screen.getByText('After installing, tap your link again.')).toBeInTheDocument()
    expect(screen.getByText('Coming soon to the App Store')).toBeInTheDocument()
    expect(container.textContent).not.toMatch(/knows? you|asked to join/i)
  })

  it('keeps the link out of the referrer', () => {
    expect(metadata.referrer).toBe('no-referrer')
  })
})
