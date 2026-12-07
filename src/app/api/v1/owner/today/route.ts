import { requireOwner } from '@/lib/authz'
import { ownerToday } from '@/lib/ownerCalendar'

/**
 * Yoyo's Today screen → `{date, closed, closedNote?, booking?, notesCount,
 * needsYou: {requests, unpaid: [{bookingId, clientName, priceCents, date}],
 * unreadThreads}, menuIssue}`. `unreadThreads` counts clients with a message she
 * hasn't opened (the demo account's left out), the Messages row on Today.
 * `menuIssue` is `no_services`, `none_fit_hours` or null: why clients can't
 * book any day, for Today's prompt to fix the menu (ADR 0120).
 */
export async function GET(request: Request) {
  const user = await requireOwner(request)
  if (user instanceof Response) return user

  return Response.json(await ownerToday(), { headers: { 'cache-control': 'private, no-store' } })
}
