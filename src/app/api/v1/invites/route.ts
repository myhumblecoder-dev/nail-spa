import { requireMember } from '@/lib/authz'
import { now } from '@/lib/clock'
import { hit } from '@/lib/rateLimit'
import { canInvite } from '@/lib/membership'
import { inviteDto } from '@/lib/dto'
import { INVITE_CREATE_LIMIT, createInvite, listInvites, parseInviteBody } from '@/lib/invites'
import { getSettings } from '@/lib/settings'

const NO_STORE = { 'cache-control': 'private, no-store' }

const BODY_MESSAGES = {
  bad_name: "Enter your friend's name in letters, up to 60 characters.",
} as const

/**
 * My invites, newest first, and the studio's link lifetime:
 * `{invites: [{id, name, state, expiresAt}], inviteTtlDays}`. The Invite tab
 * shows "expires in {inviteTtlDays} days" before the first link exists, and
 * the phone's clock can't be trusted to work it out (ux-design §4.1a). Only
 * that one setting is picked: the row holds owner-only fields.
 */
export async function GET(request: Request) {
  const user = await requireMember(request)
  if (user instanceof Response) return user

  const at = now()
  const [invites, settings] = await Promise.all([listInvites(user.id), getSettings()])
  return Response.json(
    { invites: invites.map((i) => inviteDto(i, at)), inviteTtlDays: settings.inviteTtlDays },
    { headers: NO_STORE }
  )
}

/**
 * `{name}` → `201 {invite, link}`. Returns the single-use link once, for the
 * app's share sheet; the studio sends nothing (ADR 0110). A `phone` in the
 * body is ignored. Level 2 is refused before anything else is looked at
 * (ADR 0002, 0066).
 */
export async function POST(request: Request) {
  const user = await requireMember(request)
  if (user instanceof Response) return user

  if (user.depth === null || !canInvite({ status: user.status, depth: user.depth })) {
    return Response.json({ error: 'cannot_invite' }, { status: 403, headers: NO_STORE })
  }

  const body = parseInviteBody(await request.json().catch(() => null))
  if (!body.ok) {
    return Response.json({ error: body.error, message: BODY_MESSAGES[body.error] }, { status: 400, headers: NO_STORE })
  }

  const at = now()
  const { limit, windowMs, key } = INVITE_CREATE_LIMIT
  if (!(await hit(key(user.id), limit, windowMs, at)).allowed) {
    return Response.json(
      { error: 'too_many_invites', message: "That's a lot of invites for one day. Try again tomorrow." },
      { status: 429, headers: NO_STORE }
    )
  }

  const result = await createInvite(user, body, at)
  if (!result.ok) return Response.json({ error: result.error }, { status: 403, headers: NO_STORE })
  return Response.json({ invite: inviteDto(result.invite, at), link: result.link }, { status: 201, headers: NO_STORE })
}
