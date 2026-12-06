import { after } from 'next/server'
import { requireMember } from '@/lib/authz'
import { now } from '@/lib/clock'
import { hit } from '@/lib/rateLimit'
import { REPORT_LIMIT, ReportBody, reportMessage } from '@/lib/reports'

const NO_STORE = { 'cache-control': 'private, no-store' }

/**
 * `{messageId, reason?}` → `200 {ok:true}` (also for a repeat), or one
 * identical `404 {error:"not_found"}` for every message the caller may not
 * report: missing, in someone else's thread, their own, or a system line
 * (ADR 0113). Clients and Yoyo use this one route: it returns nothing but
 * `ok`, so no owner-only data can reach a client through it.
 */
export async function POST(request: Request) {
  const user = await requireMember(request)
  if (user instanceof Response) return user

  const parsed = ReportBody.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return Response.json(
      { error: 'invalid_report', message: "We couldn't send that report." },
      { status: 400, headers: NO_STORE }
    )
  }

  // Before the lookup, so a refusal here is the same for any message id.
  const { limit, windowMs, key } = REPORT_LIMIT
  if (!(await hit(key(user.id), limit, windowMs, now())).allowed) {
    return Response.json(
      { error: 'too_many_reports', message: "That's a lot of reports for one day. Try again tomorrow." },
      { status: 429, headers: NO_STORE }
    )
  }

  // The developer's email runs after the response: a slow email service never
  // holds the answer, and a failed or lost send is retried by the tick (ADR 0117).
  const result = await reportMessage({ id: user.id, role: user.role, name: user.name }, parsed.data, { defer: after })
  if (!result.ok) return Response.json({ error: 'not_found' }, { status: 404, headers: NO_STORE })
  return Response.json({ ok: true }, { headers: NO_STORE })
}
