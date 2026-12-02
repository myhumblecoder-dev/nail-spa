import { requireMember } from '@/lib/authz'
import { now } from '@/lib/clock'
import { confirmationAskDto } from '@/lib/dto'
import { listOpenAsks } from '@/lib/joinRequests'

const NO_STORE = { 'cache-control': 'private, no-store' }

/**
 * The vouch questions waiting for me (ux §4.3): `{confirmations: [{id,
 * requesterName, askedAt}]}`, oldest first. Only my own unanswered asks on
 * requests still confirming and in time; only the name the requester typed.
 */
export async function GET(request: Request) {
  const user = await requireMember(request)
  if (user instanceof Response) return user

  const asks = await listOpenAsks(user.id, now())
  return Response.json({ confirmations: asks.map(confirmationAskDto) }, { headers: NO_STORE })
}
