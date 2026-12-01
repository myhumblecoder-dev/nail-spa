import { describe, it, expect, vi, beforeEach } from 'vitest'
import { GET } from './route'
import { prisma } from '@/lib/db'
import { authenticate } from '@/lib/apiAuth'
import { listClients } from '@/lib/clients'

vi.mock('@/lib/db', () => ({ prisma: { settings: { upsert: vi.fn() } } }))
vi.mock('@/lib/apiAuth', () => ({ authenticate: vi.fn() }))
vi.mock('@/lib/clients', () => ({ listClients: vi.fn() }))

const db = vi.mocked(prisma, true)
const mockAuthenticate = vi.mocked(authenticate)

const admitted = { status: 'ACTIVE', phoneVerifiedAt: new Date('2026-11-01T00:00:00Z'), termsVersion: 1 }
const yoyo = { id: 'persona_owner', role: 'OWNER', ...admitted }
const kara = { id: 'persona_l1', role: 'CLIENT', ...admitted }

const get = (query = '') =>
  GET(new Request(`http://localhost:3000/api/v1/owner/clients${query}`, { headers: { authorization: 'Bearer t' } }))

beforeEach(() => {
  vi.resetAllMocks()
  db.settings.upsert.mockResolvedValue({ termsVersion: 1 } as never)
  mockAuthenticate.mockResolvedValue({ user: yoyo, via: 'bearer' } as never)
  vi.mocked(listClients).mockResolvedValue({ clients: [{ id: 'persona_l2' }], removed: [{ id: 'persona_removed' }] } as never)
})

describe('GET /api/v1/owner/clients', () => {
  it('is 401 signed out and 403 for a client, reading nothing', async () => {
    mockAuthenticate.mockResolvedValue(null)
    expect((await get()).status).toBe(401)
    mockAuthenticate.mockResolvedValue({ user: kara, via: 'bearer' } as never)
    expect((await get()).status).toBe(403)
    expect(listClients).not.toHaveBeenCalled()
  })

  it('answers {clients, removed}, never cached', async () => {
    const res = await get()
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(await res.json()).toEqual({ clients: [{ id: 'persona_l2' }], removed: [{ id: 'persona_removed' }] })
    expect(listClients).toHaveBeenCalledWith({ q: '', sort: 'name' })
  })

  it('passes the search and the sort', async () => {
    await get('?q=mia&sort=last_visit')
    expect(listClients).toHaveBeenCalledWith({ q: 'mia', sort: 'last_visit' })
  })

  it('an unknown sort is 400 invalid_query', async () => {
    const res = await get('?sort=age')
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('invalid_query')
  })
})
