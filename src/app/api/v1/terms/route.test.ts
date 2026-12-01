import { describe, it, expect, vi, beforeEach } from 'vitest'
import { GET } from './route'
import { prisma } from '@/lib/db'
import { authenticate } from '@/lib/apiAuth'

vi.mock('@/lib/db', () => ({ prisma: { settings: { upsert: vi.fn() } } }))
vi.mock('@/lib/apiAuth', () => ({ authenticate: vi.fn() }))

const mockPrisma = vi.mocked(prisma, true)
const mockAuthenticate = vi.mocked(authenticate)

// Nina before she has verified her phone: the terms are readable at any stage.
const nina = { id: 'persona_newcomer', role: 'CLIENT', status: 'PENDING', phoneVerifiedAt: null, termsVersion: null }

const settingsRow = {
  id: 1,
  termsVersion: 3,
  studioTerms: 'Cancel by the evening before.',
  secretPhrase: 'babycakes',
  address: '1 Home St',
  addressNote: 'side door',
  venmoHandle: 'yoyo-nails',
}

const get = () => GET(new Request('http://localhost:3000/api/v1/terms', { headers: { authorization: 'Bearer t' } }))

beforeEach(() => {
  vi.resetAllMocks()
  mockPrisma.settings.upsert.mockResolvedValue(settingsRow as never)
})

describe('GET /api/v1/terms', () => {
  it('is 401 signed_out without a session', async () => {
    mockAuthenticate.mockResolvedValue(null)

    const res = await get()
    expect(res.status).toBe(401)
    await expect(res.json()).resolves.toEqual({ error: 'signed_out' })
  })

  it('returns the current version, the studio terms and where the platform terms and privacy policy live', async () => {
    mockAuthenticate.mockResolvedValue({ user: nina, via: 'bearer' } as never)

    const res = await get()
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toEqual({
      version: 3,
      studioTerms: 'Cancel by the evening before.',
      platformTermsUrl: '/terms',
      privacyUrl: '/privacy',
    })
  })

  it('never carries the phrase or the address (ADR 0068)', async () => {
    mockAuthenticate.mockResolvedValue({ user: nina, via: 'bearer' } as never)

    const text = await (await get()).text()
    for (const value of ['babycakes', '1 Home St', 'side door']) expect(text).not.toContain(value)
  })

  it('is not cached: a stale copy would ask for a version the server no longer accepts', async () => {
    mockAuthenticate.mockResolvedValue({ user: nina, via: 'bearer' } as never)

    expect((await get()).headers.get('cache-control')).toBe('private, no-store')
  })
})
