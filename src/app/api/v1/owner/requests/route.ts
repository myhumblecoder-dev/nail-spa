import { requireOwner } from '@/lib/authz'
import { now } from '@/lib/clock'
import { listOwnerRequests, parseListStatus } from '@/lib/joinRequests'

const NO_STORE = { 'cache-control': 'private, no-store' }

/**
 * Yoyo's request cards → `{requests: [{id, name, createdAt, deadlineAt,
 * decidedAt, status, confirmedCount, namedCount, warningsCount, canDecide}]}`;
 * `canDecide` is true while she may approve or decline (CONFIRMING or
 * WITH_OWNER, ADR 0119).
 * `?status=with_owner` (default, oldest first), `confirming`, or `decided`
 * (her decisions in the last 30 days, latest first). FILTERED requests are in
 * none of them (ADR 0003). Anything else → `400 invalid_status`.
 */
export async function GET(request: Request) {
  const user = await requireOwner(request)
  if (user instanceof Response) return user

  const status = parseListStatus(new URL(request.url).searchParams.get('status'))
  if (!status) {
    return Response.json(
      { error: 'invalid_status', message: 'Show requests that are with you, confirming, or decided.' },
      { status: 400, headers: NO_STORE },
    )
  }
  return Response.json({ requests: await listOwnerRequests(status, now()) }, { headers: NO_STORE })
}
