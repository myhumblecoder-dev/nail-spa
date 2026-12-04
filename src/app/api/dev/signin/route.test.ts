import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { POST } from './route'
import { prisma } from '@/lib/db'
import { createBearerSession, sessionCookie } from '@/lib/apiAuth'

vi.mock('@/lib/db', () => ({ prisma: { user: { findUnique: vi.fn() } } }))
vi.mock('@/lib/apiAuth', () => ({ createBearerSession: vi.fn(), sessionCookie: vi.fn() }))

const mockPrisma = vi.mocked(prisma, true)
const mockCreate = vi.mocked(createBearerSession)
const mockCookie = vi.mocked(sessionCookie)

const TOKEN = 'a'.repeat(64)
const post = (body: unknown) =>
  POST(
    new Request('http://localhost:3000/api/dev/signin', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    })
  )

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv('NODE_ENV', 'development')
  vi.stubEnv('DEV_AUTH', '1')
  mockCreate.mockResolvedValue({ sessionToken: TOKEN, expires: new Date('2027-01-01T00:00:00Z') })
  mockCookie.mockReturnValue(`ns_session=${TOKEN}; HttpOnly`)
})

afterEach(() => vi.unstubAllEnvs())

describe('POST /api/dev/signin', () => {
  it('mints an ordinary session for a persona: {token} for iOS, ns_session for the web', async () => {
    mockPrisma.user.findUnique.mockResolvedValue({ id: 'persona_l1' } as never)

    const res = await post({ persona: 'persona_l1' })
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toEqual({ token: TOKEN })
    expect(mockPrisma.user.findUnique).toHaveBeenCalledWith({ where: { id: 'persona_l1' }, select: { id: true, status: true } })
    expect(mockCreate).toHaveBeenCalledWith('persona_l1')
    expect(mockCookie).toHaveBeenCalledWith(TOKEN)
    expect(res.headers.get('set-cookie')).toBe(`ns_session=${TOKEN}; HttpOnly`)
  })

  it('refuses any id that is not a persona, without looking it up: never a skeleton key to real users', async () => {
    const res = await post({ persona: 'cku1realuserid' })

    expect(res.status).toBe(400)
    await expect(res.json()).resolves.toEqual({ error: 'unknown_persona' })
    expect(mockPrisma.user.findUnique).not.toHaveBeenCalled()
    expect(mockCreate).not.toHaveBeenCalled()
  })

  it('is 404 unknown_persona when the seed has not run', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(null)

    const res = await post({ persona: 'persona_l1' })
    expect(res.status).toBe(404)
    await expect(res.json()).resolves.toEqual({ error: 'unknown_persona' })
    expect(mockCreate).not.toHaveBeenCalled()
  })

  it('is 404 unknown_persona for a persona who deleted their account: a tombstone is nobody (ADR 0040)', async () => {
    mockPrisma.user.findUnique.mockResolvedValue({ id: 'persona_l1', status: 'DELETED' } as never)

    const res = await post({ persona: 'persona_l1' })
    expect(res.status).toBe(404)
    await expect(res.json()).resolves.toEqual({ error: 'unknown_persona' })
    expect(mockCreate).not.toHaveBeenCalled()
  })

  it.each([['no persona', {}], ['a non-string', { persona: 1 }], ['invalid JSON', '{persona:']])(
    'is 400 for %s',
    async (_label, body) => {
      expect((await post(body)).status).toBe(400)
      expect(mockCreate).not.toHaveBeenCalled()
    }
  )

  it('is 404 in production even with DEV_AUTH=1, and mints nothing', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    mockPrisma.user.findUnique.mockResolvedValue({ id: 'persona_owner' } as never)

    const res = await post({ persona: 'persona_owner' })
    expect(res.status).toBe(404)
    expect(mockCreate).not.toHaveBeenCalled()
    expect(res.headers.get('set-cookie')).toBeNull()
  })

  it('is 404 in development without DEV_AUTH=1', async () => {
    vi.stubEnv('DEV_AUTH', '')
    expect((await post({ persona: 'persona_owner' })).status).toBe(404)
    expect(mockCreate).not.toHaveBeenCalled()
  })
})
