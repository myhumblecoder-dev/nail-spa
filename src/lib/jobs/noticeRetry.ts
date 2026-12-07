// The `noticeRetry` job (ADR 0117): every tick, resend the inline notices the
// ledger says are still owed, if what they say is still true.
//
// - Only keys on the allowlist (TICK_RESENT_EVENTS in notices.ts) carry a
//   payload, so only they are ever due. Job-owned keys (reminder, briefing,
//   unpaid nudge, request card, vouch ask, the cron's decline) are left to
//   their jobs, which re-check before sending; a stuck one is only marked
//   failed, for its job to decide (`retake`).
// - A `failed` row with attempts left is resent once its backoff has passed;
//   a row left `claimed` by a run that died is taken back after the timeout.
// - Before resending, the row must be younger than MAX_RESEND_AGE_MS and its
//   event still true now (noticeTruth.ts). Otherwise it is given up quietly:
//   by design, not a fault. A report email too old to send is given up loudly.
// - The resend goes through the same channel code under the same key, so it
//   owes only what didn't get through, and the line, the email and the push
//   each show once.
// - The sweep stops taking rows after RETRY_BUDGET_MS of wall clock, so a slow
//   provider can't run the tick out of time; the rest wait for the next tick.
//
// Registered last in src/lib/jobs.ts, so the jobs that own their keys go first.

import {
  dueForRetry,
  emptyTally,
  markGivenUp,
  readPayload,
  retake,
  tally,
  MAX_RESEND_AGE_MS,
  type NoticeTally,
} from '@/lib/notices'
import { resendNotice } from '@/lib/notify'
import { resendEmail } from '@/lib/email'
import { staleReason } from '@/lib/noticeTruth'

/** Wall-clock time the sweep may spend taking new rows in one tick. */
export const RETRY_BUDGET_MS = 30_000

/**
 * `elapsedClock`: the wall clock for the budget, not clock.now(), which a
 * developer may have fixed; injectable for tests.
 */
export async function retryNotices(
  now: Date,
  { elapsedClock = () => Date.now() }: { elapsedClock?: () => number } = {}
): Promise<NoticeTally> {
  const t = emptyTally()
  const started = elapsedClock()
  for (const row of await dueForRetry(now)) {
    if (elapsedClock() - started >= RETRY_BUDGET_MS) break
    try {
      const notice = await retake(row)
      if (!notice) {
        // Another run took it, or it was a stuck row only handed back to its job.
        tally(t, { status: 'skipped' })
        continue
      }
      const payload = readPayload(notice.payload)
      if (!payload) {
        await markGivenUp(notice, 'payload unreadable', { loud: true })
        tally(t, { status: 'failed' })
        continue
      }
      const stale =
        now.getTime() - notice.createdAt.getTime() > MAX_RESEND_AGE_MS
          ? 'stale: too old to resend'
          : await staleReason(notice.key, now)
      if (stale) {
        // A report email that never went out is the one a person must hear about.
        await markGivenUp(notice, stale, { loud: payload.kind === 'email' })
        tally(t, { status: 'skipped' })
        continue
      }
      const result = payload.kind === 'email' ? await resendEmail(notice, payload) : await resendNotice(notice, payload)
      tally(t, result)
    } catch (error) {
      // Ids only. A row left claimed here is taken back by a later tick.
      console.error(`[noticeRetry] notice ${row.id} failed:`, error instanceof Error ? error.message : String(error))
      tally(t, { status: 'failed' })
    }
  }
  return t
}
