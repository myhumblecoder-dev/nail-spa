import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { POST } from './route'
import { prisma } from '@/lib/db'
import { authenticate } from '@/lib/apiAuth'
import { now } from '@/lib/clock'
import { ME_SELECT } from '@/lib/dto'

vi.mock('@/lib/db', () => ({
  prisma: {
    user: { updateMany: vi.fn(), findUnique: vi.fn() },
    settings: { upsert: vi.fn() },
  },
}))
vi.mock('@/lib/apiAuth', () => ({ authenticate: vi.fn() }))
vi.mock('@/lib/clock', () => ({ now: vi.fn() }))

const mockPrisma = vi.mocked(prisma, true)
const mockAuthenticate = vi.mocked(authenticate)
const mockNow = vi.mocked(now)

const APP_URL = 'http://localhost:3000'
const NOW = new Date('2026-12-01T15:00:00Z')
const verified = new Date('2026-11-01T12:00:00Z')

type Row = {
  id: string
  name: string
  role: string
  status: string
  termsVersion: number | null
  termsAcceptedAt: Date | null
  depth: number | null
  isDemo: boolean
}

// Nina just after signing in: PENDING, no terms yet, no join request, and no
// phone (there is no phone step, ADR 0110).
const nina: Row = {
  id: 'persona_newcomer',
  name: 'Nina',
  role: 'CLIENT',
  status: 'PENDING',
  termsVersion: null,
  termsAcceptedAt: null,
  depth: null,
  isDemo: false,
}
const kara: Row = { ...nina, id: 'persona_l1', name: 'Kara', status: 'ACTIVE', depth: 1, termsVersion: 1, termsAcceptedAt: verified }
const yoyo: Row = { ...kara, id: 'persona_owner', name: 'Yoyo', role: 'OWNER', depth: 0 }

// What the route reads back through ME_SELECT after the write.
const meRow = (user: Row, termsVersion: number) => ({
  id: user.id,
  name: user.name,
  role: user.role,
  status: user.status,
  termsVersion,
  depth: user.depth,
  isDemo: user.isDemo,
  joinRequest: null,
})

// The conditional write touched `count` rows; the re-read returns `row`.
const stored = (row: ReturnType<typeof meRow>, count = 1) => {
  mockPrisma.user.updateMany.mockResolvedValue({ count } as never)
  mockPrisma.user.findUnique.mockResolvedValue(row as never)
}

// Only a row not already on the current version is written, so a repeat or a
// racing accept can never move the first acceptance time.
const conditionalWrite = (id: string, version: number) => ({
  where: { id, OR: [{ termsVersion: null }, { termsVersion: { not: version } }] },
  data: { termsVersion: version, termsAcceptedAt: NOW },
})

const signedIn = (user: object, via: 'bearer' | 'cookie' = 'bearer') =>
  mockAuthenticate.mockResolvedValue({ user, via } as never)

const post = (body: unknown, headers: Record<string, string> = { authorization: 'Bearer t' }) =>
  POST(
    new Request(`${APP_URL}/api/v1/terms/accept`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
  )

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv('APP_URL', APP_URL)
  mockNow.mockReturnValue(NOW)
  mockPrisma.settings.upsert.mockResolvedValue({ termsVersion: 1, studioTerms: 'terms' } as never)
})

afterEach(() => vi.unstubAllEnvs())

describe('POST /api/v1/terms/accept', () => {
  it('is 401 signed_out without a session', async () => {
    mockAuthenticate.mockResolvedValue(null)

    const res = await post({ version: 1 })
    expect(res.status).toBe(401)
    await expect(res.json()).resolves.toEqual({ error: 'signed_out' })
  })

  it('stores the version and the time, and answers with /me: Nina moves on to needs_door', async () => {
    signedIn(nina)
    stored(meRow(nina, 1))

    const res = await post({ version: 1 })
    expect(res.status).toBe(200)
    expect(mockPrisma.user.updateMany).toHaveBeenCalledWith(conditionalWrite('persona_newcomer', 1))
    expect(mockPrisma.user.findUnique).toHaveBeenCalledWith({ where: { id: 'persona_newcomer' }, select: ME_SELECT })
    const body = await res.json()
    expect(body.stage).toBe('needs_door')
    expect(body.termsVersionRequired).toBe(1)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
  })

  it('is 409 terms_changed with the current version when the client accepted an older one', async () => {
    signedIn(nina)
    mockPrisma.settings.upsert.mockResolvedValue({ termsVersion: 2 } as never)

    const res = await post({ version: 1 })
    expect(res.status).toBe(409)
    await expect(res.json()).resolves.toEqual({ error: 'terms_changed', version: 2 })
    expect(mockPrisma.user.updateMany).not.toHaveBeenCalled()
  })

  it('is 409 terms_changed for a version that is not the current one in either direction', async () => {
    signedIn(nina)

    const res = await post({ version: 0 })
    expect(res.status).toBe(409)
    await expect(res.json()).resolves.toEqual({ error: 'terms_changed', version: 1 })

    expect((await post({ version: 7 })).status).toBe(409)
    expect(mockPrisma.user.updateMany).not.toHaveBeenCalled()
  })

  it('never asks for a phone: a user with a legacy unverified phone row accepts like anyone (ADR 0110)', async () => {
    // A user who was at needs_phone before the change (local or preview data only, Q3).
    signedIn({ ...nina, phone: null, phoneVerifiedAt: null } as Row)
    stored(meRow(nina, 1))

    const res = await post({ version: 1 })
    expect(res.status).toBe(200)
    expect(mockPrisma.user.updateMany).toHaveBeenCalledWith(conditionalWrite('persona_newcomer', 1))
    expect((await res.json()).stage).toBe('needs_door')
  })

  // The server, not only the app, makes sure nobody is admitted nameless
  // (review of #147): the terms screen saves the name with PATCH /me first.
  it('is 409 needs_name while the caller has no name, storing nothing', async () => {
    signedIn({ ...nina, name: null })

    const res = await post({ version: 1 })
    expect(res.status).toBe(409)
    await expect(res.json()).resolves.toEqual({ error: 'needs_name' })
    expect(mockPrisma.user.updateMany).not.toHaveBeenCalled()
  })

  it('accepts once the name is saved (PATCH /me, then accept)', async () => {
    signedIn({ ...nina, name: null })
    expect((await post({ version: 1 })).status).toBe(409)

    // The next request reads the session row again, now with the name.
    signedIn({ ...nina, name: 'Nina Park' })
    stored({ ...meRow(nina, 1), name: 'Nina Park' })
    const res = await post({ version: 1 })
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({ name: 'Nina Park', stage: 'needs_door' })
  })

  it.each([
    ['no body', ''],
    ['not JSON', '{version'],
    ['no version', {}],
    ['a string version', { version: '1' }],
    ['a fractional version', { version: 1.5 }],
  ])('is 400 invalid_version for %s', async (_label, body) => {
    signedIn(nina)

    const res = await post(body)
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('invalid_version')
    expect(mockPrisma.user.updateMany).not.toHaveBeenCalled()
  })

  it('brings an active member back from needs_terms to active on the new version', async () => {
    mockPrisma.settings.upsert.mockResolvedValue({ termsVersion: 2 } as never)
    signedIn(kara)
    stored(meRow(kara, 2))

    const res = await post({ version: 2 })
    expect(res.status).toBe(200)
    expect((await res.json()).stage).toBe('active')
  })

  it('treats the owner like everyone else: Yoyo re-accepts a new version too', async () => {
    mockPrisma.settings.upsert.mockResolvedValue({ termsVersion: 2 } as never)
    signedIn(yoyo)
    stored(meRow(yoyo, 2))

    expect((await post({ version: 1 })).status).toBe(409)
    expect((await post({ version: 2 })).status).toBe(200)
    expect(mockPrisma.user.updateMany).toHaveBeenCalledTimes(1)
    expect(mockPrisma.user.updateMany).toHaveBeenCalledWith(conditionalWrite('persona_owner', 2))
  })

  it('keeps the first acceptance time when the same version is accepted again (a double tap)', async () => {
    signedIn(kara)
    stored(meRow(kara, 1), 0)

    const res = await post({ version: 1 })
    expect(res.status).toBe(200)
    expect((await res.json()).stage).toBe('active')
    // The guard is in the WHERE, so the database leaves the row alone.
    expect(mockPrisma.user.updateMany).toHaveBeenCalledWith(conditionalWrite('persona_l1', 1))
    expect(mockPrisma.user.findUnique).toHaveBeenCalledWith({ where: { id: 'persona_l1' }, select: ME_SELECT })
  })

  it('is race-safe: two accepts read the session before either writes, and only the first sets the time', async () => {
    // Both requests saw Kara on v1; the other one already stored v2.
    mockPrisma.settings.upsert.mockResolvedValue({ termsVersion: 2 } as never)
    signedIn(kara)
    stored(meRow(kara, 2), 0)

    const res = await post({ version: 2 })
    expect(res.status).toBe(200)
    expect((await res.json()).stage).toBe('active')
    expect(mockPrisma.user.updateMany).toHaveBeenCalledWith(conditionalWrite('persona_l1', 2))
  })

  it('is 401 signed_out if the user row vanished before the re-read', async () => {
    signedIn(nina)
    mockPrisma.user.updateMany.mockResolvedValue({ count: 0 } as never)
    mockPrisma.user.findUnique.mockResolvedValue(null)

    const res = await post({ version: 1 })
    expect(res.status).toBe(401)
    await expect(res.json()).resolves.toEqual({ error: 'signed_out' })
  })

  it('refuses a removed member: 403 forbidden and nothing stored (ADR 0074)', async () => {
    signedIn({ ...kara, status: 'REMOVED' })

    const res = await post({ version: 1 })
    expect(res.status).toBe(403)
    expect(mockPrisma.user.updateMany).not.toHaveBeenCalled()
  })

  describe('CSRF (ADR 0029)', () => {
    it('refuses a website post without our Origin', async () => {
      signedIn(nina, 'cookie')

      const res = await post({ version: 1 }, {})
      expect(res.status).toBe(403)
      await expect(res.json()).resolves.toEqual({ error: 'bad_origin' })
      expect(mockPrisma.user.updateMany).not.toHaveBeenCalled()
    })

    it('accepts a website post from our Origin', async () => {
      signedIn(nina, 'cookie')
      stored(meRow(nina, 1))

      expect((await post({ version: 1 }, { origin: APP_URL })).status).toBe(200)
    })
  })
})
