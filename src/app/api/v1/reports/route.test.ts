import { describe, it, expect, vi, beforeEach } from 'vitest'
import { after } from 'next/server'
import { POST } from './route'
import { prisma } from '@/lib/db'
import { authenticate } from '@/lib/apiAuth'
import { reportMessage } from '@/lib/reports'

vi.mock('@/lib/db', () => ({ prisma: { settings: { upsert: vi.fn() }, rateLimit: { upsert: vi.fn() } } }))
vi.mock('@/lib/apiAuth', () => ({ authenticate: vi.fn() }))
vi.mock('next/server', () => ({ after: vi.fn() }))
// The real body rule and limit; only the write is faked.
vi.mock('@/lib/reports', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/reports')>()),
  reportMessage: vi.fn(),
}))

const db = vi.mocked(prisma, true)
const mockAuthenticate = vi.mocked(authenticate)

const admitted = { status: 'ACTIVE', termsVersion: 1 }
const kara = { id: 'persona_l1', name: 'Kara Lee', role: 'CLIENT', ...admitted }
const yoyo = { id: 'persona_owner', name: 'Yoyo', role: 'OWNER', ...admitted }

const post = (body: unknown, headers: Record<string, string> = { authorization: 'Bearer t' }) =>
  POST(
    new Request('http://localhost:3000/api/v1/reports', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    })
  )

beforeEach(() => {
  vi.resetAllMocks()
  db.settings.upsert.mockResolvedValue({ termsVersion: 1 } as never)
  db.rateLimit.upsert.mockResolvedValue({ count: 1 } as never)
  mockAuthenticate.mockResolvedValue({ user: kara, via: 'bearer' } as never)
  vi.mocked(reportMessage).mockResolvedValue({ ok: true })
})

describe('POST /api/v1/reports', () => {
  it('Kara reports a message: 200 {ok:true}, uncached, reported as her', async () => {
    const res = await post({ messageId: 'msg_kara_2', reason: 'offensive' })
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(await res.json()).toEqual({ ok: true })
    expect(reportMessage).toHaveBeenCalledWith(
      { id: 'persona_l1', role: 'CLIENT', name: 'Kara Lee' },
      { messageId: 'msg_kara_2', reason: 'offensive' },
      // The developer's email goes out after the response (ADR 0117).
      { defer: after }
    )
  })

  it('Yoyo uses the same route', async () => {
    mockAuthenticate.mockResolvedValue({ user: yoyo, via: 'bearer' } as never)
    expect((await post({ messageId: 'msg_kara_1' })).status).toBe(200)
    expect(reportMessage).toHaveBeenCalledWith(
      { id: 'persona_owner', role: 'OWNER', name: 'Yoyo' },
      { messageId: 'msg_kara_1' },
      { defer: after }
    )
  })

  it('every refused message is one identical 404', async () => {
    vi.mocked(reportMessage).mockResolvedValue({ ok: false })
    const res = await post({ messageId: 'msg_mia_1' })
    expect(res.status).toBe(404)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(await res.json()).toEqual({ error: 'not_found' })
  })

  it.each([
    ['no message id', { reason: 'spam' }],
    ['a free-text reason', { messageId: 'msg_kara_2', reason: 'rude' }],
    ['not JSON', 'nope'],
  ])('%s is 400 invalid_report and reports nothing', async (_label, body) => {
    const res = await post(body)
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('invalid_report')
    expect(reportMessage).not.toHaveBeenCalled()
  })

  it('over 20 a day is 429 before any message is looked up, so the limit says nothing about a message', async () => {
    db.rateLimit.upsert.mockResolvedValue({ count: 21 } as never)
    const res = await post({ messageId: 'msg_kara_2' })
    expect(res.status).toBe(429)
    expect((await res.json()).error).toBe('too_many_reports')
    expect(reportMessage).not.toHaveBeenCalled()
    expect(db.rateLimit.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ create: expect.objectContaining({ key: 'reports:user:persona_l1' }) })
    )
  })

  it('is 401 without a session', async () => {
    mockAuthenticate.mockResolvedValue(null)
    expect((await post({ messageId: 'msg_kara_2' })).status).toBe(401)
    expect(reportMessage).not.toHaveBeenCalled()
  })

  it('a removed member is 403 and reports nothing', async () => {
    mockAuthenticate.mockResolvedValue({ user: { ...kara, status: 'REMOVED' }, via: 'bearer' } as never)
    expect((await post({ messageId: 'msg_kara_2' })).status).toBe(403)
    expect(reportMessage).not.toHaveBeenCalled()
  })
})
