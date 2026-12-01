import { requireOwner } from '@/lib/authz'
import { inviteTree } from '@/lib/clients'

/**
 * The invite tree → `{roots: [{id, name, depth, joinedVia, status, children}]}`,
 * nested by invitedBy. `depth` is the stored level, not the nesting (ADR 0070).
 * Yoyo first; a requester approved with no YES is a root of their own.
 */
export async function GET(request: Request) {
  const user = await requireOwner(request)
  if (user instanceof Response) return user

  return Response.json({ roots: await inviteTree() }, { headers: { 'cache-control': 'private, no-store' } })
}
