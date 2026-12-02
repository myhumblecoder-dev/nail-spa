import { describe, it, expect, vi, beforeEach } from 'vitest'
import { GET } from './route'
import { prisma } from '@/lib/db'
import { authenticate } from '@/lib/apiAuth'
import { ownerThreads } from '@/lib/messages'

vi.mock('@/lib/db', () => ({ prisma: { settings: { upsert: vi.fn() } } }))
vi.mock('@/lib/apiAuth', () => ({ authenticate: vi.fn() }))
vi.mock('@/lib/messages', () => ({ ownerThreads: vi.fn() }))

const db = vi.mocked(prisma, true)
const mockAuthenticate = vi.mocked(authenticate)

const admitted = { status: 'ACTIVE', phoneVerifiedAt: new Date('2026-11-01T00:00:00Z'), termsVersion: 1 }
const yoyo = { id: 'persona_owner', role: 'OWNER', ...admitted }
const mia = { id: 'persona_l2', role: 'CLIENT', ...admitted }

const threads = [
  {
    clientId: 'persona_l1',
    clientName: 'Kara Lee',
    lastMessage: 'Can I do almond shape?',
    lastFromOwner: false,
    lastAt: '2026-12-01T15:00:00.000Z',
    unread: 1,
    canReply: true,
  },
]

const get = () => GET(new Request('http://localhost:3000/api/v1/owner/threads', { headers: { authorization: 'Bearer t' } }))

beforeEach(() => {
  vi.resetAllMocks()
  db.settings.upsert.mockResolvedValue({ termsVersion: 1 } as never)
  mockAuthenticate.mockResolvedValue({ user: yoyo, via: 'bearer' } as never)
  vi.mocked(ownerThreads).mockResolvedValue(threads)
})

describe('GET /api/v1/owner/threads', () => {
  it("Yoyo's inbox: {threads}, uncached", async () => {
    const res = await get()
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(await res.json()).toEqual({ threads })
  })

  it('a client gets 403 and nothing is read', async () => {
    mockAuthenticate.mockResolvedValue({ user: mia, via: 'bearer' } as never)
    expect((await get()).status).toBe(403)
    expect(ownerThreads).not.toHaveBeenCalled()
  })
})
