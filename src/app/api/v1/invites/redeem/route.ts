import { prisma } from '@/lib/db'
import { requireSignedIn } from '@/lib/authz'
import { now } from '@/lib/clock'
import { getSettings } from '@/lib/settings'
import { ME_SELECT, meDto } from '@/lib/dto'
import { redeemInvite } from '@/lib/invites'

const NO_STORE = { 'cache-control': 'private, no-store' }

// ux-design §4.1: one generic copy for every unusable link: unknown, expired,
// revoked, already used by someone else, or from an inviter no longer a member.
const NOT_VALID = {
  error: 'invite_not_valid',
  message: "This invite link isn't working. Ask your friend to send you a new one.",
} as const

/**
 * `{code}` → `200 {stage, me}`. Admits the first PENDING redeemer at the
 * inviter's depth + 1, whoever they are (ADR 0110), and pushes Yoyo who
 * joined via whom; the App Review demo code admits anyone as the demo account,
 * silently (ADR 0110, Q10). An already-admitted member gets the same 200 and nothing
 * changes. Every failure is one `403 invite_not_valid` (ADR 0037, 0047, 0090).
 */
export async function POST(request: Request) {
  const user = await requireSignedIn(request)
  if (user instanceof Response) return user

  const body = await request.json().catch(() => null)
  if (typeof body?.code !== 'string') {
    return Response.json({ error: 'invalid_body' }, { status: 400, headers: NO_STORE })
  }

  const settings = await getSettings()
  const result = await redeemInvite(user, body.code, now(), settings.termsVersion)
  switch (result.kind) {
    case 'not_valid':
      return Response.json(NOT_VALID, { status: 403, headers: NO_STORE })
    case 'needs_terms':
    case 'needs_name':
      return Response.json({ error: result.kind }, { status: 409, headers: NO_STORE })
  }

  const me = await prisma.user.findUnique({ where: { id: user.id }, select: ME_SELECT })
  if (!me) return Response.json({ error: 'signed_out' }, { status: 401, headers: NO_STORE })
  const meBody = meDto(me, settings)
  return Response.json({ stage: meBody.stage, me: meBody }, { headers: NO_STORE })
}
