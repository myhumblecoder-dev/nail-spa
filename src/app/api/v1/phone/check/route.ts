import { prisma } from '@/lib/db'
import { requireSignedIn } from '@/lib/authz'
import { now } from '@/lib/clock'
import { sessionCookie } from '@/lib/apiAuth'
import { identityHmac } from '@/lib/blocklist'
import { clientIp } from '@/lib/rateLimit'
import { getProviders } from '@/lib/providers'
import { getSettings } from '@/lib/settings'
import { ME_SELECT, meDto } from '@/lib/dto'
import { codeShaped, personName, phoneCheckLimits, usPhone, withinLimits } from '@/lib/phone'
import { claimVerifiedPhone } from '@/lib/accountLink'

const NO_STORE = { 'cache-control': 'private, no-store' }

function fail(status: number, error: string, message?: string) {
  return Response.json(message ? { error, message } : { error }, { status, headers: NO_STORE })
}

/**
 * `{phone, code, name}`: proves the number with the code, then applies it
 * (src/lib/accountLink.ts, architecture §2.4–2.5): the number becomes the
 * caller's (also a later phone change, ADR 0033), makes them the owner
 * (ADR 0035), links this sign-in to the member who holds it (ADR 0031), or
 * gives the neutral removed stage (ADR 0039, 0086). Until the code is
 * approved nothing about the number is looked up, so a wrong code reads the
 * same for every number (ADR 0037).
 *
 * A phone change by an admitted member is this same step (S12.1): a free
 * number becomes theirs and they stay active; another live member's number
 * is `409 phone_in_use`, a blocked one `403 phone_unavailable`, and either
 * leaves everything as it was (ADR 0086). Linking applies only to an empty
 * PENDING caller.
 *
 * Answers `{me}`; after a link, the session is re-issued for the member:
 * `{token, expires, me}` for the app, the session cookie for the website.
 */
export async function POST(request: Request) {
  const user = await requireSignedIn(request)
  if (user instanceof Response) return user

  const body = await request.json().catch(() => null)
  const phone = usPhone(body?.phone)
  if (!phone) return fail(400, 'bad_phone', 'Enter a US mobile number, like 555 555 0123.')
  const name = personName(body?.name)
  if (!name) return fail(400, 'bad_name', 'Enter your name in letters, up to 60 characters.')

  const at = now()
  const limits = phoneCheckLimits({ userId: user.id, phoneHmac: identityHmac('phone', phone), ip: clientIp(request) })
  if (!(await withinLimits(limits, at))) {
    return fail(429, 'too_many_codes', "That's a lot of tries. Please wait a while and try again.")
  }

  const badCode = () => fail(400, 'bad_code', "That code didn't work. Check the text and try again.")
  if (!codeShaped(body?.code)) return badCode()
  const check = await getProviders().verify.checkVerification(phone, body.code)
  if (!check.approved) {
    if (check.tooManyAttempts) {
      return fail(429, 'too_many_codes', "That's a lot of tries. Please wait a while and try again.")
    }
    return check.expired ? fail(400, 'code_expired', 'That code has expired. Send a new one.') : badCode()
  }

  const result = await claimVerifiedPhone({ userId: user.id, phone, name, now: at, ownerPhone: process.env.OWNER_PHONE })
  switch (result.kind) {
    case 'in_use':
      return fail(409, 'phone_in_use', "That number's already linked to another account. Message us if that's wrong.")
    case 'unavailable':
      return fail(403, 'phone_unavailable', "That number can't be used. Message us if that's wrong.")
    case 'signed_out':
      return fail(401, 'signed_out')
  }

  const [me, settings] = await Promise.all([
    prisma.user.findUnique({ where: { id: result.userId }, select: ME_SELECT }),
    getSettings(),
  ])
  if (!me) return fail(401, 'signed_out')
  const meBody = meDto(me, settings)

  if (result.kind !== 'linked') return Response.json({ me: meBody }, { headers: NO_STORE })

  // authenticate() decides by the Authorization header alone when present,
  // so its presence says which carrier this session came in on. The website
  // never sees the token: it would defeat the httpOnly cookie.
  if (request.headers.has('authorization')) {
    return Response.json({ token: result.token, expires: result.expires, me: meBody }, { headers: NO_STORE })
  }
  return Response.json({ me: meBody }, { headers: { ...NO_STORE, 'set-cookie': sessionCookie(result.token) } })
}
