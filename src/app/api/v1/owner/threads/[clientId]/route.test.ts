import { describe, it, expect, vi, beforeEach } from 'vitest'
import { GET, POST } from './route'
import { prisma } from '@/lib/db'
import { authenticate } from '@/lib/apiAuth'
import { ownerReply, ownerThread } from '@/lib/messages'

vi.mock('@/lib/db', () => ({ prisma: { settings: { upsert: vi.fn() } } }))
vi.mock('@/lib/apiAuth', () => ({ authenticate: vi.fn() }))
// The real body rule; only the reads and writes are faked.
vi.mock('@/lib/messages', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/messages')>()),
  ownerThread: vi.fn(), ownerReply: vi.fn(),
}))

const db = vi.mocked(prisma, true)
const mockAuthenticate = vi.mocked(authenticate)

const admitted = { status: 'ACTIVE', phoneVerifiedAt: new Date('2026-11-01T00:00:00Z'), termsVersion: 1 }
const yoyo = { id: 'persona_owner', role: 'OWNER', ...admitted }
const mia = { id: 'persona_l2', role: 'CLIENT', ...admitted }

const reply = { id: 'msg_reply', body: 'Of course!', fromOwner: true, createdAt: '2026-12-01T15:00:00.000Z', readAt: null }
const thread = { client: { id: 'persona_l1', name: 'Kara Lee', canReply: true }, messages: [reply], hasMore: false }

const ctx = (clientId: string) => ({ params: Promise.resolve({ clientId }) })
const get = (clientId = 'persona_l1', query = '') =>
  GET(
    new Request(`http://localhost:3000/api/v1/owner/threads/${clientId}${query}`, { headers: { authorization: 'Bearer t' } }),
    ctx(clientId)
  )
const post = (body: unknown, clientId = 'persona_l1') =>
  POST(
    new Request(`http://localhost:3000/api/v1/owner/threads/${clientId}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer t' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
    ctx(clientId)
  )

beforeEach(() => {
  vi.resetAllMocks()
  db.settings.upsert.mockResolvedValue({ termsVersion: 1 } as never)
  mockAuthenticate.mockResolvedValue({ user: yoyo, via: 'bearer' } as never)
  vi.mocked(ownerThread).mockResolvedValue({ ok: true, thread })
  vi.mocked(ownerReply).mockResolvedValue({ ok: true, message: reply })
})

describe('GET /api/v1/owner/threads/[clientId]', () => {
  it("Mia GETting Kara's thread gets 403, and nothing is read or marked", async () => {
    mockAuthenticate.mockResolvedValue({ user: mia, via: 'bearer' } as never)
    expect((await get()).status).toBe(403)
    expect(ownerThread).not.toHaveBeenCalled()
  })

  it("Yoyo reads Kara's thread, uncached", async () => {
    const res = await get()
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(await res.json()).toEqual(thread)
    expect(ownerThread).toHaveBeenCalledWith('persona_l1', undefined)
  })

  it('passes before=<id> through', async () => {
    await get('persona_l1', '?before=msg_kara_2')
    expect(ownerThread).toHaveBeenCalledWith('persona_l1', 'msg_kara_2')
  })

  it('passes a refusal through with its status', async () => {
    vi.mocked(ownerThread).mockResolvedValue({ ok: false, status: 404, error: 'not_found', message: "We couldn't find that client." })
    const res = await get('nobody')
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'not_found', message: "We couldn't find that client." })
  })
})

describe('POST /api/v1/owner/threads/[clientId]', () => {
  it('Yoyo replies: 201 {message}', async () => {
    const res = await post({ body: 'Of course!' })
    expect(res.status).toBe(201)
    expect(await res.json()).toEqual({ message: reply })
    expect(ownerReply).toHaveBeenCalledWith('persona_l1', 'Of course!')
  })

  it('a removed client is 409 client_inactive', async () => {
    vi.mocked(ownerReply).mockResolvedValue({
      ok: false,
      status: 409,
      error: 'client_inactive',
      message: 'This client is no longer active, so the thread is read-only.',
    })
    const res = await post({ body: 'hello' }, 'persona_removed')
    expect(res.status).toBe(409)
    expect((await res.json()).error).toBe('client_inactive')
  })

  it('is 400 invalid_body for an empty, blank or too long body', async () => {
    for (const body of ['not json', {}, { body: '' }, { body: ' \n ' }, { body: 'x'.repeat(2001) }]) {
      const res = await post(body)
      expect(res.status).toBe(400)
      expect((await res.json()).error).toBe('invalid_body')
    }
    expect(ownerReply).not.toHaveBeenCalled()
  })

  it('a client gets 403 and nothing is written', async () => {
    mockAuthenticate.mockResolvedValue({ user: mia, via: 'bearer' } as never)
    expect((await post({ body: 'hi' })).status).toBe(403)
    expect(ownerReply).not.toHaveBeenCalled()
  })
})
