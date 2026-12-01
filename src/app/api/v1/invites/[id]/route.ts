import { requireMember } from '@/lib/authz'
import { now } from '@/lib/clock'
import { inviteDto } from '@/lib/dto'
import { revokeInvite } from '@/lib/invites'

const NO_STORE = { 'cache-control': 'private, no-store' }

/**
 * Revoke my unused invite → `200 {invite}` (state `revoked`). Anyone else's,
 * a used one and a missing one are the same 404 (ADR 0037).
 */
export async function DELETE(request: Request, ctx: RouteContext<'/api/v1/invites/[id]'>) {
  const user = await requireMember(request)
  if (user instanceof Response) return user

  const { id } = await ctx.params
  const at = now()
  const invite = await revokeInvite(user.id, id, at)
  if (!invite) {
    return Response.json(
      { error: 'not_found', message: "We couldn't find that invite." },
      { status: 404, headers: NO_STORE }
    )
  }
  return Response.json({ invite: inviteDto(invite, at) }, { headers: NO_STORE })
}
