import { describe, it, expect, vi, beforeEach } from 'vitest'
import { getSettingsCached } from '@/lib/settings'
import { generateMetadata } from './layout'

vi.mock('next/server', () => ({ connection: vi.fn(async () => undefined) }))
vi.mock('@/lib/settings', () => ({ getSettingsCached: vi.fn() }))

const read = vi.mocked(getSettingsCached)

describe('root layout metadata', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('titles pages with the studio name from Settings', async () => {
    read.mockResolvedValue({ studioName: 'Yoyo Nails' } as never)
    await expect(generateMetadata()).resolves.toMatchObject({
      title: { default: 'Yoyo Nails', template: '%s · Yoyo Nails' },
    })
  })

  it('falls back to "Yo Candy Nails" instead of failing the page when Settings cannot be read', async () => {
    // A preview database without the schema, or the database down: the page
    // itself may still render, so the title must not take it down.
    read.mockRejectedValue(new Error('relation "Settings" does not exist'))
    await expect(generateMetadata()).resolves.toMatchObject({
      title: { default: 'Yo Candy Nails', template: '%s · Yo Candy Nails' },
      robots: { index: false, follow: false },
    })
    expect(console.error).toHaveBeenCalled()
  })
})
