import { now } from '@/lib/clock'
import { isCronRequest, runDueJobs } from '@/lib/jobs'

const NO_STORE = { 'cache-control': 'no-store' }

/**
 * Vercel Cron, hourly (`vercel.json`, ADR 0054), with `Authorization: Bearer
 * $CRON_SECRET`. Runs every job that is due and not yet done and answers
 * `{studioDate, studioMinute, jobs: {<name>: {sent, skipped, failed}}}`.
 * Safe to call twice or at once: a second run reports what the first already
 * did as `skipped` (architecture §6.2, §14.7).
 */
export async function GET(request: Request) {
  if (!isCronRequest(request.headers.get('authorization'), process.env.CRON_SECRET)) {
    return Response.json({ error: 'unauthorized' }, { status: 401, headers: NO_STORE })
  }
  try {
    return Response.json(await runDueJobs(now()), { headers: NO_STORE })
  } catch (error) {
    // Logged for Vercel's cron log; the response never echoes it.
    console.error('cron: tick failed', error)
    return Response.json({ error: 'tick_failed' }, { status: 500, headers: NO_STORE })
  }
}
