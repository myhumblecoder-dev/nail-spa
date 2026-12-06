import { createHash, timingSafeEqual } from 'node:crypto'
import { getSettings, type Settings } from '@/lib/settings'
import { studioDateAndMinute } from '@/lib/studioTime'
import { resendMemberAsks, runRequestDeadlines } from '@/lib/joinRequests'
import { expireWindows } from '@/lib/rateLimit'
import { emptyTally, type NoticeTally } from '@/lib/notices'
import { REMINDER_HOUR, sendReminders } from '@/lib/jobs/reminders'
import { sendUnpaidNudge } from '@/lib/jobs/unpaidNudge'
import { BRIEFING_HOUR, sendEveningBriefing } from '@/lib/jobs/eveningBriefing'
import { retryNotices } from '@/lib/jobs/noticeRetry'

// The scheduled jobs behind GET /api/cron/tick (architecture §6.2, ADRs 0054,
// 0055, 0098). One hourly tick runs every job that is due and not yet done:
// "due" is a studio-local test, "not yet done" is each job's own conditional
// updates and Notice keys, so a late, repeated or overlapping tick catches up
// without doing anything twice. A failed Notice is retried by the job that
// owns its key, the next time that job runs, and any failed or stuck Notice,
// inline sends included, by `noticeRetry` (ADR 0117).

export type StudioNow = { date: string; minute: number }

export type Job = {
  name: string
  /** Whether the job should run at this studio-local moment. Pure. */
  dueAt: (studioNow: StudioNow, settings: Settings) => boolean
  run: (now: Date) => Promise<NoticeTally>
}

export type TickResult = { studioDate: string; studioMinute: number; jobs: Record<string, NoticeTally> }

export const anyTick = (): boolean => true

/**
 * Due from `hour`:00 studio time until midnight: "hour ≥ X", never "hour ==
 * X", so a missed or late tick still runs it and DST cannot skip it (ADR 0054).
 * For the evening jobs (reminders 17, unpaid nudge 18, briefing 19).
 */
export const fromHour =
  (hour: number) =>
  (studioNow: StudioNow): boolean =>
    studioNow.minute >= hour * 60

export const JOBS: Job[] = [
  { name: 'requestDeadlines', dueAt: anyTick, run: (now) => runRequestDeadlines(now) },
  { name: 'vouchAsks', dueAt: anyTick, run: (now) => resendMemberAsks(now) },
  {
    name: 'rateLimitCleanup',
    dueAt: anyTick,
    run: async (now) => {
      await expireWindows(now)
      return emptyTally()
    },
  },
  // The evening jobs (S11.3, S11.4): due from their hour until midnight, done
  // once per key, so a late tick or a booking made after the hour still gets them.
  { name: 'reminders', dueAt: fromHour(REMINDER_HOUR), run: (now) => sendReminders(now) },
  { name: 'unpaidNudge', dueAt: fromHour(18), run: (now) => sendUnpaidNudge(now) },
  { name: 'eveningBriefing', dueAt: fromHour(BRIEFING_HOUR), run: (now) => sendEveningBriefing(now) },
  // Last: the jobs above retry the keys they own first, so this resends only
  // what nothing else will, failed or stuck, from the stored payload (ADR 0117).
  { name: 'noticeRetry', dueAt: anyTick, run: (now) => retryNotices(now) },
]

/**
 * Runs each due job in order, at `now` (from clock.now() in the route). A job
 * that throws is reported as one failure and never stops the next; its work is
 * picked up by the next tick.
 */
export async function runDueJobs(now: Date, jobs: Job[] = JOBS): Promise<TickResult> {
  const settings = await getSettings()
  const { date, minute } = studioDateAndMinute(now, settings.timezone)
  const result: TickResult = { studioDate: date, studioMinute: minute, jobs: {} }
  for (const job of jobs) {
    if (!job.dueAt({ date, minute }, settings)) continue
    try {
      result.jobs[job.name] = await job.run(now)
    } catch (error) {
      console.error(`cron: job ${job.name} failed`, error)
      result.jobs[job.name] = { sent: 0, skipped: 0, failed: 1 }
    }
  }
  return result
}

const digest = (s: string) => createHash('sha256').update(s, 'utf8').digest()

/**
 * Vercel Cron's `Authorization: Bearer $CRON_SECRET`, compared in constant
 * time (hashed first, so the length does not leak either). An unset or blank
 * secret refuses everyone: the tick is never open.
 */
export function isCronRequest(authorization: string | null, secret: string | undefined): boolean {
  if (!secret) return false
  return timingSafeEqual(digest(authorization ?? ''), digest(`Bearer ${secret}`))
}
