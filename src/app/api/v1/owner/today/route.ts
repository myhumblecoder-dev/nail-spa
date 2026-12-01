import { requireOwner } from '@/lib/authz'
import { ownerToday } from '@/lib/ownerCalendar'

/**
 * Yoyo's Today screen → `{date, closed, closedNote?, booking?, notesCount,
 * needsYou: {requests, unpaid: [{bookingId, clientName, priceCents, date}],
 * unreadThreads}}`.
 */
export async function GET(request: Request) {
  const user = await requireOwner(request)
  if (user instanceof Response) return user

  return Response.json(await ownerToday(), { headers: { 'cache-control': 'private, no-store' } })
}
