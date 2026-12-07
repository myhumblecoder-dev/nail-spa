import { requireOwner } from '@/lib/authz'
import { ownerThreads } from '@/lib/messages'

/**
 * Yoyo's inbox → `{threads: [{clientId, clientName, lastMessage,
 * lastFromOwner, lastSystem, lastAt, unread, canReply}]}`, unread first, then
 * the latest.
 */
export async function GET(request: Request) {
  const user = await requireOwner(request)
  if (user instanceof Response) return user

  return Response.json({ threads: await ownerThreads() }, { headers: { 'cache-control': 'private, no-store' } })
}
