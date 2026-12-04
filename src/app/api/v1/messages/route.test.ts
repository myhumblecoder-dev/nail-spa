import { describe, it, expect, vi, beforeEach } from 'vitest'
import { GET, POST } from './route'
import { prisma } from '@/lib/db'
import { authenticate } from '@/lib/apiAuth'
import { clientThread, postClientMessage } from '@/lib/messages'

vi.mock('@/lib/db', () => ({ prisma: { settings: { upsert: vi.fn() } } }))
vi.mock('@/lib/apiAuth', () => ({ authenticate: vi.fn() }))
// The real body rule; only the reads and writes are faked.
vi.mock('@/lib/messages', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/messages')>()),
  clientThread: vi.fn(), postClientMessage: vi.fn(),
}))

const db = vi.mocked(prisma, true)
const mockAuthenticate = vi.mocked(authenticate)

const admitted = { status: 'ACTIVE', phoneVerifiedAt: new Date('2026-11-01T00:00:00Z'), termsVersion: 1 }
const kara = { id: 'persona_l1', name: 'Kara Lee', role: 'CLIENT', ...admitted }
const yoyo = { id: 'persona_owner', name: 'Yoyo', role: 'OWNER', ...admitted }

const message = { id: 'msg_new', body: 'Can I do almond shape?', fromOwner: false, createdAt: '2026-12-01T15:00:00.000Z' }
const page = { messages: [message], hasMore: false }

const get = (query = '') =>
  GET(new Request(`http://localhost:3000/api/v1/messages${query}`, { headers: { authorization: 'Bearer t' } }))
const post = (body: unknown, headers: Record<string, string> = { authorization: 'Bearer t' }) =>
  POST(
    new Request('http://localhost:3000/api/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    })
  )

beforeEach(() => {
  vi.resetAllMocks()
  db.settings.upsert.mockResolvedValue({ termsVersion: 1 } as never)
  mockAuthenticate.mockResolvedValue({ user: kara, via: 'bearer' } as never)
  vi.mocked(clientThread).mockResolvedValue({ ok: true, page })
  vi.mocked(postClientMessage).mockResolvedValue(message)
})

describe('GET /api/v1/messages', () => {
  it("Kara reads her own thread, uncached", async () => {
    const res = await get()
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(await res.json()).toEqual(page)
    expect(clientThread).toHaveBeenCalledWith('persona_l1', undefined)
  })

  it('passes before=<id> through for older pages', async () => {
    await get('?before=msg_kara_1')
    expect(clientThread).toHaveBeenCalledWith('persona_l1', 'msg_kara_1')
  })

  it('an unknown before id is 400 invalid_before', async () => {
    vi.mocked(clientThread).mockResolvedValue({ ok: false, error: 'invalid_before' })
    const res = await get('?before=msg_mia_1')
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('invalid_before')
  })

  it('is 401 without a session', async () => {
    mockAuthenticate.mockResolvedValue(null)
    expect((await get()).status).toBe(401)
    expect(clientThread).not.toHaveBeenCalled()
  })

  it('a removed member is 403 and reads nothing', async () => {
    mockAuthenticate.mockResolvedValue({ user: { ...kara, status: 'REMOVED' }, via: 'bearer' } as never)
    expect((await get()).status).toBe(403)
    expect(clientThread).not.toHaveBeenCalled()
  })

  it('Yoyo has no client thread of her own: 403', async () => {
    mockAuthenticate.mockResolvedValue({ user: yoyo, via: 'bearer' } as never)
    expect((await get()).status).toBe(403)
    expect(clientThread).not.toHaveBeenCalled()
  })
})

describe('POST /api/v1/messages', () => {
  it('Kara writes to Yoyo: 201 {message}', async () => {
    const res = await post({ body: 'Can I do almond shape?' })
    expect(res.status).toBe(201)
    expect(await res.json()).toEqual({ message })
    expect(postClientMessage).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'persona_l1', name: 'Kara Lee' }),
      'Can I do almond shape?'
    )
  })

  it('is 401 signed_out when the account was deleted while the post was in flight (review of PR #132)', async () => {
    vi.mocked(postClientMessage).mockResolvedValue(null)
    const res = await post({ body: 'hi' })
    expect(res.status).toBe(401)
    await expect(res.json()).resolves.toEqual({ error: 'signed_out' })
  })

  it('takes up to 2000 characters, trimmed', async () => {
    expect((await post({ body: `  ${'x'.repeat(2000)}  ` })).status).toBe(201)
    expect(postClientMessage).toHaveBeenCalledWith(expect.anything(), 'x'.repeat(2000))
  })

  it('is 400 invalid_body with a message for an empty, blank, too long or missing body', async () => {
    for (const body of ['not json', {}, { body: '' }, { body: '   ' }, { body: 'x'.repeat(2001) }, { body: 42 }]) {
      const res = await post(body)
      expect(res.status).toBe(400)
      const json = await res.json()
      expect(json.error).toBe('invalid_body')
      expect(json.message).toEqual(expect.any(String))
    }
    expect(postClientMessage).not.toHaveBeenCalled()
  })

  it('is 403 bad_origin for a cookie post from another site (ADR 0029)', async () => {
    mockAuthenticate.mockResolvedValue({ user: kara, via: 'cookie' } as never)
    expect((await post({ body: 'hi' }, { origin: 'https://evil.example' })).status).toBe(403)
    expect(postClientMessage).not.toHaveBeenCalled()
  })

  it('Yoyo cannot post into a client thread through the client route: 403', async () => {
    mockAuthenticate.mockResolvedValue({ user: yoyo, via: 'bearer' } as never)
    expect((await post({ body: 'hi' })).status).toBe(403)
    expect(postClientMessage).not.toHaveBeenCalled()
  })

  it('a removed member is 403 and writes nothing', async () => {
    mockAuthenticate.mockResolvedValue({ user: { ...kara, status: 'REMOVED' }, via: 'bearer' } as never)
    expect((await post({ body: 'hi' })).status).toBe(403)
    expect(postClientMessage).not.toHaveBeenCalled()
  })
})
