// The `noticeRetry` job (ADR 0117): every tick, resend what the ledger says is
// still owed. A `failed` row with attempts left is resent from its stored
// payload once its backoff has passed; a row left `claimed` by a run that died
// is taken back after the timeout. Both go through the same channel code under
// the same key, so a resend owes only what didn't get through and the record
// line, the email and the push each show once (notices.ts, `retake`). A row
// that runs out of attempts is logged once, where its last attempt fails.
// Registered last in src/lib/jobs.ts, so the jobs that own their keys retry
// first and this only picks up what nothing else will.

import {
  dueForRetry,
  emptyTally,
  markGivenUp,
  readPayload,
  retake,
  tally,
  type NoticeTally,
} from '@/lib/notices'
import { resendNotice } from '@/lib/notify'
import { resendEmail } from '@/lib/email'

export async function retryNotices(now: Date): Promise<NoticeTally> {
  const t = emptyTally()
  for (const row of await dueForRetry(now)) {
    try {
      const notice = await retake(row)
      if (!notice) {
        // Another run took it, or it was a stuck row only handed back to its job.
        tally(t, { status: 'skipped' })
        continue
      }
      const payload = readPayload(notice.payload)
      if (!payload) {
        await markGivenUp(notice, 'payload unreadable')
        tally(t, { status: 'failed' })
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
