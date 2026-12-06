import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getSettings } from '@/lib/settings'
import { runRequestDeadlines, resendMemberAsks } from '@/lib/joinRequests'
import { expireWindows } from '@/lib/rateLimit'
import { sendReminders } from '@/lib/jobs/reminders'
import { sendUnpaidNudge } from '@/lib/jobs/unpaidNudge'
import { sendEveningBriefing } from '@/lib/jobs/eveningBriefing'
import { retryNotices } from '@/lib/jobs/noticeRetry'
import { anyTick, fromHour, isCronRequest, JOBS, runDueJobs, type Job } from './jobs'

vi.mock('@/lib/settings', () => ({ getSettings: vi.fn() }))
vi.mock('@/lib/joinRequests', () => ({ runRequestDeadlines: vi.fn(), resendMemberAsks: vi.fn() }))
vi.mock('@/lib/rateLimit', () => ({ expireWindows: vi.fn() }))
vi.mock('@/lib/jobs/reminders', () => ({ REMINDER_HOUR: 17, sendReminders: vi.fn() }))
vi.mock('@/lib/jobs/unpaidNudge', () => ({ sendUnpaidNudge: vi.fn() }))
vi.mock('@/lib/jobs/eveningBriefing', () => ({ BRIEFING_HOUR: 19, sendEveningBriefing: vi.fn() }))
vi.mock('@/lib/jobs/noticeRetry', () => ({ retryNotices: vi.fn() }))

const NY = { timezone: 'America/New_York' }
const zero = { sent: 0, skipped: 0, failed: 0 }

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(getSettings).mockResolvedValue(NY as never)
  vi.mocked(retryNotices).mockResolvedValue(zero)
})

const job = (name: string, dueAt: Job['dueAt'], stats = { sent: 1, skipped: 0, failed: 0 }): Job => ({
  name,
  dueAt,
  run: vi.fn(async () => stats),
})

describe('runDueJobs', () => {
  it('reports the studio date and minute, and each due job’s counts', async () => {
    const at = new Date('2026-12-02T15:30:00Z') // 10:30 in New York (EST)
    const deadlines = job('requestDeadlines', anyTick, { sent: 2, skipped: 1, failed: 0 })

    expect(await runDueJobs(at, [deadlines])).toEqual({
      studioDate: '2026-12-02',
      studioMinute: 10 * 60 + 30,
      jobs: { requestDeadlines: { sent: 2, skipped: 1, failed: 0 } },
    })
    expect(deadlines.run).toHaveBeenCalledWith(at)
  })

  it('a job that is not due does not run and is not reported', async () => {
    const evening = job('briefing', fromHour(19))
    const result = await runDueJobs(new Date('2026-12-02T15:30:00Z'), [evening])
    expect(result.jobs).toEqual({})
    expect(evening.run).not.toHaveBeenCalled()
  })

  it('dueAt is given the studio-local now and the settings', async () => {
    const dueAt = vi.fn(() => false)
    await runDueJobs(new Date('2026-12-02T15:30:00Z'), [job('x', dueAt)])
    expect(dueAt).toHaveBeenCalledWith({ date: '2026-12-02', minute: 630 }, NY)
  })

  it('one job throwing is reported failed and never stops the next', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const broken: Job = { name: 'broken', dueAt: anyTick, run: vi.fn(async () => Promise.reject(new Error('db'))) }
    const next = job('next', anyTick)

    const result = await runDueJobs(new Date('2026-12-02T15:30:00Z'), [broken, next])
    expect(result.jobs).toEqual({ broken: { sent: 0, skipped: 0, failed: 1 }, next: { sent: 1, skipped: 0, failed: 0 } })
    expect(error).toHaveBeenCalled()
    error.mockRestore()
  })
})

describe('fromHour: "hour ≥ X and not yet done" (ADR 0054)', () => {
  it('is due from X:00 studio time to midnight, so a late tick catches up', () => {
    const due = fromHour(17)
    expect(due({ date: '2026-12-01', minute: 16 * 60 + 59 })).toBe(false)
    expect(due({ date: '2026-12-01', minute: 17 * 60 })).toBe(true)
    expect(due({ date: '2026-12-01', minute: 23 * 60 + 59 })).toBe(true)
  })
})

describe('daily fallback at 01:00 UTC runs every evening job (ADR 0054, both DST offsets)', () => {
  // The evening jobs S11.3/S11.4 register: reminder 17:00, unpaid 18:00, briefing 19:00.
  const evening = () => [job('reminder', fromHour(17)), job('unpaid', fromHour(18)), job('briefing', fromHour(19))]

  it.each([
    ['2026-12-02T01:00:00Z', '2026-12-01', 20 * 60], // EST, UTC-5
    ['2026-07-02T01:00:00Z', '2026-07-01', 21 * 60], // EDT, UTC-4
  ])('a tick only at %s is studio date %s, and all three are due', async (utc, studio, minute) => {
    const result = await runDueJobs(new Date(utc), evening())
    expect(result.studioDate).toBe(studio)
    expect(result.studioMinute).toBe(minute)
    expect(Object.keys(result.jobs)).toEqual(['reminder', 'unpaid', 'briefing'])
  })

  it('a "~21:00 UTC" daily schedule would miss them in winter: 16:00 EST', async () => {
    const result = await runDueJobs(new Date('2026-12-01T21:00:00Z'), evening())
    expect(result.studioMinute).toBe(16 * 60)
    expect(result.jobs).toEqual({})
  })

  it('hourly ticks run each one once its hour comes, on the same studio date', async () => {
    const ran: string[] = []
    for (let h = 0; h < 24; h += 1) {
      const at = new Date(Date.UTC(2026, 11, 1, 5 + h)) // 00:00 … 23:00 EST on 1 Dec
      const result = await runDueJobs(at, evening())
      expect(result.studioDate).toBe('2026-12-01')
      ran.push(`${h}:${Object.keys(result.jobs).join(',')}`)
    }
    expect(ran[16]).toBe('16:')
    expect(ran[17]).toBe('17:reminder')
    expect(ran[18]).toBe('18:reminder,unpaid')
    expect(ran[19]).toBe('19:reminder,unpaid,briefing')
    expect(ran[23]).toBe('23:reminder,unpaid,briefing')
  })
})

describe('JOBS', () => {
  const anyTickJobs = ['requestDeadlines', 'vouchAsks', 'rateLimitCleanup']

  it('registers the any-tick jobs, the evening reminder (17:00), unpaid nudge (18:00) and briefing (19:00), then the notice retry', () => {
    expect(JOBS.map((j) => j.name)).toEqual([...anyTickJobs, 'reminders', 'unpaidNudge', 'eveningBriefing', 'noticeRetry'])
    for (const j of JOBS.filter((j) => [...anyTickJobs, 'noticeRetry'].includes(j.name))) {
      expect(j.dueAt({ date: '2026-12-01', minute: 0 }, NY as never)).toBe(true)
    }
  })

  // Last, so a job that owns its keys retries them first and the sweep only
  // picks up what nothing else will (ADR 0117).
  it('noticeRetry runs on every tick, after every other job, with now', async () => {
    const at = new Date('2026-12-02T15:30:00Z')
    vi.mocked(retryNotices).mockResolvedValue({ sent: 1, skipped: 0, failed: 1 })

    const { jobs } = await runDueJobs(at)

    expect(Object.keys(jobs).at(-1)).toBe('noticeRetry')
    expect(jobs.noticeRetry).toEqual({ sent: 1, skipped: 0, failed: 1 })
    expect(retryNotices).toHaveBeenCalledWith(at)
  })

  it.each([
    ['reminders', 17],
    ['unpaidNudge', 18],
    ['eveningBriefing', 19],
  ])('%s is due from %i:00 studio time until midnight', (name, hour) => {
    const j = JOBS.find((x) => x.name === name)!
    expect(j.dueAt({ date: '2026-12-01', minute: hour * 60 - 1 }, NY as never)).toBe(false)
    expect(j.dueAt({ date: '2026-12-01', minute: hour * 60 }, NY as never)).toBe(true)
    expect(j.dueAt({ date: '2026-12-01', minute: 23 * 60 + 59 }, NY as never)).toBe(true)
  })

  it('a morning tick runs only the any-tick jobs with now; cleanup reports no sends', async () => {
    const at = new Date('2026-12-02T15:30:00Z') // 10:30 EST
    vi.mocked(runRequestDeadlines).mockResolvedValue({ sent: 1, skipped: 2, failed: 0 })
    vi.mocked(resendMemberAsks).mockResolvedValue({ sent: 0, skipped: 1, failed: 0 })
    vi.mocked(expireWindows).mockResolvedValue(3)

    expect((await runDueJobs(at)).jobs).toEqual({
      requestDeadlines: { sent: 1, skipped: 2, failed: 0 },
      vouchAsks: { sent: 0, skipped: 1, failed: 0 },
      rateLimitCleanup: zero,
      noticeRetry: zero,
    })
    expect(runRequestDeadlines).toHaveBeenCalledWith(at)
    expect(resendMemberAsks).toHaveBeenCalledWith(at)
    expect(expireWindows).toHaveBeenCalledWith(at)
    expect(sendReminders).not.toHaveBeenCalled()
    expect(sendUnpaidNudge).not.toHaveBeenCalled()
    expect(sendEveningBriefing).not.toHaveBeenCalled()
  })

  it.each([
    // 17:05 and 18:05 studio time in winter (EST) and summer (EDT): the UTC hour moves, the studio hour does not.
    ['2026-12-02T22:05:00Z', ['reminders']],
    ['2026-07-02T21:05:00Z', ['reminders']],
    ['2026-12-02T23:05:00Z', ['reminders', 'unpaidNudge']],
    ['2026-07-02T22:05:00Z', ['reminders', 'unpaidNudge']],
    // 19:05 studio time: the briefing too, in both offsets.
    ['2026-12-03T00:05:00Z', ['reminders', 'unpaidNudge', 'eveningBriefing']],
    ['2026-07-02T23:05:00Z', ['reminders', 'unpaidNudge', 'eveningBriefing']],
    // The daily fallback (01:00 UTC) runs all three on the studio's evening.
    ['2026-12-02T01:00:00Z', ['reminders', 'unpaidNudge', 'eveningBriefing']],
    ['2026-07-02T01:00:00Z', ['reminders', 'unpaidNudge', 'eveningBriefing']],
  ])('a tick at %s runs %j with now', async (utc, evening) => {
    const at = new Date(utc)
    for (const fn of [runRequestDeadlines, resendMemberAsks, sendReminders, sendUnpaidNudge, sendEveningBriefing]) {
      vi.mocked(fn).mockResolvedValue({ sent: 1, skipped: 0, failed: 0 })
    }

    const ran = Object.keys((await runDueJobs(at)).jobs)

    expect(ran).toEqual([...anyTickJobs, ...evening, 'noticeRetry'])
    if (evening.includes('reminders')) expect(sendReminders).toHaveBeenCalledWith(at)
    if (evening.includes('unpaidNudge')) expect(sendUnpaidNudge).toHaveBeenCalledWith(at)
    else expect(sendUnpaidNudge).not.toHaveBeenCalled()
    if (evening.includes('eveningBriefing')) expect(sendEveningBriefing).toHaveBeenCalledWith(at)
    else expect(sendEveningBriefing).not.toHaveBeenCalled()
  })
})

describe('isCronRequest (Vercel Cron sends Authorization: Bearer $CRON_SECRET)', () => {
  it('accepts exactly the secret', () => {
    expect(isCronRequest('Bearer dev-cron-secret', 'dev-cron-secret')).toBe(true)
  })

  it.each([
    [null],
    [''],
    ['dev-cron-secret'],
    ['Bearer '],
    ['Bearer dev-cron-secreT'],
    ['Bearer dev-cron-secret '],
    ['Bearer dev-cron-secret-and-more'],
    ['bearer dev-cron-secret'],
    ['Basic dev-cron-secret'],
  ])('refuses %j', (header) => {
    expect(isCronRequest(header, 'dev-cron-secret')).toBe(false)
  })

  it('fails closed when CRON_SECRET is unset or blank, even for "Bearer "', () => {
    expect(isCronRequest('Bearer ', undefined)).toBe(false)
    expect(isCronRequest('Bearer undefined', undefined)).toBe(false)
    expect(isCronRequest('Bearer ', '')).toBe(false)
  })
})
