import { describe, it, expect, vi, beforeEach } from 'vitest'
import { POST } from './route'
import { prisma } from '@/lib/db'
import { authenticate } from '@/lib/apiAuth'
import { addNote } from '@/lib/clients'

vi.mock('@/lib/db', () => ({ prisma: { settings: { upsert: vi.fn() } } }))
vi.mock('@/lib/apiAuth', () => ({ authenticate: vi.fn() }))
vi.mock('@/lib/clients', async (orig) => ({ ...(await orig<typeof import('@/lib/clients')>()), addNote: vi.fn() }))

const db = vi.mocked(prisma, true)
const mockAuthenticate = vi.mocked(authenticate)

const admitted = { status: 'ACTIVE', phoneVerifiedAt: new Date('2026-11-01T00:00:00Z'), termsVersion: 1 }
const yoyo = { id: 'persona_owner', role: 'OWNER', ...admitted }
const kara = { id: 'persona_l1', role: 'CLIENT', ...admitted }
const note = { id: 'n1', body: 'Prefers almond.', createdAt: '2026-12-01T15:00:00.000Z', updatedAt: '2026-12-01T15:00:00.000Z' }

const post = (body: unknown, id = 'persona_l2') =>
  POST(
    new Request(`http://localhost:3000/api/v1/owner/clients/${id}/notes`, {
      method: 'POST',
      headers: { authorization: 'Bearer t', 'content-type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) },
  )

beforeEach(() => {
  vi.resetAllMocks()
  db.settings.upsert.mockResolvedValue({ termsVersion: 1 } as never)
  mockAuthenticate.mockResolvedValue({ user: yoyo, via: 'bearer' } as never)
  vi.mocked(addNote).mockResolvedValue(note)
})

describe('POST /api/v1/owner/clients/[id]/notes', () => {
  it('is 403 for a client, and writes nothing', async () => {
    mockAuthenticate.mockResolvedValue({ user: kara, via: 'bearer' } as never)
    expect((await post({ body: 'x' })).status).toBe(403)
    expect(addNote).not.toHaveBeenCalled()
  })

  it('adds the note, trimmed → 201 {note}', async () => {
    const res = await post({ body: '  Prefers almond.  ' })
    expect(res.status).toBe(201)
    expect(await res.json()).toEqual({ note })
    expect(addNote).toHaveBeenCalledWith('persona_l2', 'Prefers almond.')
  })

  it.each([
    ['empty', { body: '   ' }],
    ['over 2000 characters', { body: 'x'.repeat(2001) }],
    ['not JSON', 'nope'],
    ['missing', {}],
  ])('%s is 400 invalid_body', async (_name, body) => {
    const res = await post(body)
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('invalid_body')
    expect(addNote).not.toHaveBeenCalled()
  })

  it('2000 characters is fine', async () => {
    expect((await post({ body: 'x'.repeat(2000) })).status).toBe(201)
  })

  it('not a client → 404 not_found', async () => {
    vi.mocked(addNote).mockResolvedValue(null)
    expect((await post({ body: 'x' }, 'persona_owner')).status).toBe(404)
  })
})
