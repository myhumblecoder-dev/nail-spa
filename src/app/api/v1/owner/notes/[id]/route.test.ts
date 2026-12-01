import { describe, it, expect, vi, beforeEach } from 'vitest'
import { PATCH, DELETE } from './route'
import { prisma } from '@/lib/db'
import { authenticate } from '@/lib/apiAuth'
import { deleteNote, updateNote } from '@/lib/clients'

vi.mock('@/lib/db', () => ({ prisma: { settings: { upsert: vi.fn() } } }))
vi.mock('@/lib/apiAuth', () => ({ authenticate: vi.fn() }))
vi.mock('@/lib/clients', async (orig) => ({
  ...(await orig<typeof import('@/lib/clients')>()),
  updateNote: vi.fn(),
  deleteNote: vi.fn(),
}))

const db = vi.mocked(prisma, true)
const mockAuthenticate = vi.mocked(authenticate)

const admitted = { status: 'ACTIVE', phoneVerifiedAt: new Date('2026-11-01T00:00:00Z'), termsVersion: 1 }
const yoyo = { id: 'persona_owner', role: 'OWNER', ...admitted }
const kara = { id: 'persona_l1', role: 'CLIENT', ...admitted }
const note = { id: 'note_mia', body: 'Edited', createdAt: '2026-11-24T12:00:00.000Z', updatedAt: '2026-12-01T15:00:00.000Z' }

const req = (method: string, body?: unknown) =>
  new Request('http://localhost:3000/api/v1/owner/notes/note_mia', {
    method,
    headers: { authorization: 'Bearer t', 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
const ctx = (id = 'note_mia') => ({ params: Promise.resolve({ id }) })

beforeEach(() => {
  vi.resetAllMocks()
  db.settings.upsert.mockResolvedValue({ termsVersion: 1 } as never)
  mockAuthenticate.mockResolvedValue({ user: yoyo, via: 'bearer' } as never)
  vi.mocked(updateNote).mockResolvedValue(note)
  vi.mocked(deleteNote).mockResolvedValue(true)
})

describe('PATCH /api/v1/owner/notes/[id]', () => {
  it('is 403 for a client', async () => {
    mockAuthenticate.mockResolvedValue({ user: kara, via: 'bearer' } as never)
    expect((await PATCH(req('PATCH', { body: 'x' }), ctx())).status).toBe(403)
    expect(updateNote).not.toHaveBeenCalled()
  })

  it('edits → 200 {note}', async () => {
    const res = await PATCH(req('PATCH', { body: ' Edited ' }), ctx())
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ note })
    expect(updateNote).toHaveBeenCalledWith('note_mia', 'Edited')
  })

  it('1–2000 characters, else 400 invalid_body', async () => {
    expect((await PATCH(req('PATCH', { body: '' }), ctx())).status).toBe(400)
    expect((await PATCH(req('PATCH', { body: 'x'.repeat(2001) }), ctx())).status).toBe(400)
    expect(updateNote).not.toHaveBeenCalled()
  })

  it('an unknown note is 404', async () => {
    vi.mocked(updateNote).mockResolvedValue(null)
    expect((await PATCH(req('PATCH', { body: 'x' }), ctx('nope'))).status).toBe(404)
  })
})

describe('DELETE /api/v1/owner/notes/[id]', () => {
  it('is 403 for a client', async () => {
    mockAuthenticate.mockResolvedValue({ user: kara, via: 'bearer' } as never)
    expect((await DELETE(req('DELETE'), ctx())).status).toBe(403)
    expect(deleteNote).not.toHaveBeenCalled()
  })

  it('deletes → 204', async () => {
    const res = await DELETE(req('DELETE'), ctx())
    expect(res.status).toBe(204)
    expect(deleteNote).toHaveBeenCalledWith('note_mia')
  })

  it('an unknown note is 404', async () => {
    vi.mocked(deleteNote).mockResolvedValue(false)
    expect((await DELETE(req('DELETE'), ctx('nope'))).status).toBe(404)
  })
})
