import { requireSignedIn } from '@/lib/authz'
import { now } from '@/lib/clock'
import { identityHmac } from '@/lib/blocklist'
import { clientIp } from '@/lib/rateLimit'
import { getProviders } from '@/lib/providers'
import { phoneStartLimits, usPhone, withinLimits } from '@/lib/phone'

const NO_STORE = { 'cache-control': 'private, no-store' }

/**
 * Texts a verification code to `{phone}` (ADR 0033, 0049). The answer is
 * `200 {sent: true}` for every well-formed US number: free, a member's, the
 * owner's or blocked (ADR 0037), so this route never looks the number up.
 * Who holds it is decided at `phone/check`, after the code proves the caller
 * holds the phone. Sends cost money, so every one is rate limited
 * (architecture §8.1) with one identical 429.
 */
export async function POST(request: Request) {
  const user = await requireSignedIn(request)
  if (user instanceof Response) return user

  const body = await request.json().catch(() => null)
  const phone = usPhone(body?.phone)
  if (!phone) {
    return Response.json(
      { error: 'bad_phone', message: 'Enter a US mobile number, like 555 555 0123.' },
      { status: 400, headers: NO_STORE }
    )
  }

  const limits = phoneStartLimits({ userId: user.id, phoneHmac: identityHmac('phone', phone), ip: clientIp(request) })
  if (!(await withinLimits(limits, now()))) {
    return Response.json(
      { error: 'too_many_codes', message: "That's a lot of codes. Please wait a while and try again." },
      { status: 429, headers: NO_STORE }
    )
  }

  // A provider refusal (a landline, a number Twilio won't text) depends on
  // the number, so it is logged and answered like a send.
  const sent = await getProviders().verify.startVerification(phone)
  if (!sent.ok) console.warn(`[phone/start] verification not started: ${sent.error ?? 'unknown'}`)

  return Response.json({ sent: true }, { headers: NO_STORE })
}
