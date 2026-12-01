import { describe, it, expect, vi, beforeEach } from 'vitest'
import { GET } from './route'
import { prisma } from '@/lib/db'

vi.mock('@/lib/db', () => ({ prisma: { $queryRaw: vi.fn() } }))

const mockQuery = vi.mocked(prisma.$queryRaw)

beforeEach(() => vi.resetAllMocks())

describe('GET /api/health', () => {
  it('is {ok:true} after a trivial query', async () => {
    mockQuery.mockResolvedValue([{ '?column?': 1 }] as never)

    const res = await GET()
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toEqual({ ok: true })
    expect(mockQuery).toHaveBeenCalledTimes(1)
    expect(String((mockQuery.mock.calls[0][0] as unknown as string[]).join(''))).toMatch(/SELECT 1/)
  })

  it('is 503 {ok:false} when the database is unreachable, without echoing the error', async () => {
    mockQuery.mockRejectedValue(new Error('connect ECONNREFUSED 127.0.0.1:5433'))
    vi.spyOn(console, 'error').mockImplementation(() => {})

    const res = await GET()
    expect(res.status).toBe(503)
    await expect(res.json()).resolves.toEqual({ ok: false })
  })

  it('is never cached', async () => {
    mockQuery.mockResolvedValue([] as never)
    expect((await GET()).headers.get('cache-control')).toBe('no-store')
  })
})
