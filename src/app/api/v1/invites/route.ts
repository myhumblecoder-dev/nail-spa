import { after } from 'next/server'
import { requireMember } from '@/lib/authz'
import { now } from '@/lib/clock'
import { hit } from '@/lib/rateLimit'
import { canInvite } from '@/lib/membership'
import { inviteDto } from '@/lib/dto'
import { INVITE_CREATE_LIMIT, createInvite, listInvites, parseInviteBody, sendInviteText } from '@/lib/invites'

const NO_STORE = { 'cache-control': 'private, no-store' }

const BODY_MESSAGES = {
  phone_required: "Enter your friend's mobile number.",
  bad_phone: "That doesn't look like a mobile number.",
  bad_name: "Enter your friend's name in letters, up to 60 characters.",
} as const

/** My invites, newest first: `{invites: [{id, name, state, expiresAt}]}`. */
export async function GET(request: Request) {
  const user = await requireMember(request)
  if (user instanceof Response) return user

  const at = now()
  const invites = await listInvites(user.id)
  return Response.json({ invites: invites.map((i) => inviteDto(i, at)) }, { headers: NO_STORE })
}

/**
 * `{name, phone}` → `201 {invite, link}`. Texts the link to the friend and
 * returns it once for the share sheet. Inviting someone who is already a
 * member answers exactly the same and texts nothing (ADR 0037). Level 2 is
 * refused before anything else is looked at (ADR 0002, 0066).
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
  // Whether the number may be texted, and the send itself, happen after the
  // response for every invite alike: neither the lookup nor a provider's
  // latency can then tell the inviter whose number it is (ADR 0037, 0090).
  const { text } = result
  after(() => sendInviteText(text))
  return Response.json({ invite: inviteDto(result.invite, at), link: result.link }, { status: 201, headers: NO_STORE })
}
