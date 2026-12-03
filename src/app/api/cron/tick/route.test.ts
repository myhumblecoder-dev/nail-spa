import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GET } from './route'
import { now } from '@/lib/clock'
import { runDueJobs } from '@/lib/jobs'

// Only the job runner is replaced: the bearer check is the real one.
vi.mock('@/lib/jobs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/jobs')>()),
  runDueJobs: vi.fn(),
}))
vi.mock('@/lib/clock', () => ({ now: vi.fn() }))

const NOW = new Date('2026-12-03T22:00:00Z')
const RESULT = {
  studioDate: '2026-12-03',
  studioMinute: 17 * 60,
  jobs: { requestDeadlines: { sent: 1, skipped: 0, failed: 0 } },
}

const tick = (authorization?: string) =>
  GET(new Request('http://localhost/api/cron/tick', { headers: authorization ? { authorization } : {} }))

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv('CRON_SECRET', 'dev-cron-secret')
  vi.mocked(now).mockReturnValue(NOW)
  vi.mocked(runDueJobs).mockResolvedValue(RESULT)
})

afterEach(() => vi.unstubAllEnvs())

describe('GET /api/cron/tick', () => {
  it('401 without the bearer secret, and nothing runs', async () => {
    const res = await tick()
    expect(res.status).toBe(401)
    await expect(res.json()).resolves.toEqual({ error: 'unauthorized' })
    expect(runDueJobs).not.toHaveBeenCalled()
  })

  it('401 with a wrong secret', async () => {
    expect((await tick('Bearer not-the-secret')).status).toBe(401)
    expect(runDueJobs).not.toHaveBeenCalled()
  })

  it('401 for everyone when CRON_SECRET is not set', async () => {
    vi.stubEnv('CRON_SECRET', '')
    expect((await tick('Bearer ')).status).toBe(401)
    expect(runDueJobs).not.toHaveBeenCalled()
  })

  it('runs every due job at clock.now() and returns what each did', async () => {
    const res = await tick('Bearer dev-cron-secret')
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toEqual(RESULT)
    expect(runDueJobs).toHaveBeenCalledWith(NOW)
  })

  it('is never cached', async () => {
    expect((await tick('Bearer dev-cron-secret')).headers.get('cache-control')).toBe('no-store')
    expect((await tick()).headers.get('cache-control')).toBe('no-store')
  })

  it('500 without the error text when the tick itself fails', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(runDueJobs).mockRejectedValue(new Error('connect ECONNREFUSED 127.0.0.1:5433'))
    const res = await tick('Bearer dev-cron-secret')
    expect(res.status).toBe(500)
    await expect(res.json()).resolves.toEqual({ error: 'tick_failed' })
    expect(error).toHaveBeenCalled()
    error.mockRestore()
  })
})
