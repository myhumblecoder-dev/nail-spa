import { after } from 'next/server'
import { requireMember } from '@/lib/authz'
import { now } from '@/lib/clock'
import { confirmationDto } from '@/lib/dto'
import { answerConfirmation, findConfirmation, maybeHandToOwner, parseAnswer } from '@/lib/joinRequests'

const NO_STORE = { 'cache-control': 'private, no-store' }

// Anyone else's confirmation id answers exactly like one that does not exist
// (ADR 0037): the id in a vouch link is not a credential.
const notFound = () => Response.json({ error: 'not_found' }, { status: 404, headers: NO_STORE })

/** One of my vouch asks: `{id, requesterName, state: open|answered|closed}`. */
export async function GET(request: Request, ctx: RouteContext<'/api/v1/confirmations/[id]'>) {
  const user = await requireMember(request)
  if (user instanceof Response) return user

  const { id } = await ctx.params
  const row = await findConfirmation(user.id, id)
  if (!row) return notFound()
  return Response.json(confirmationDto(row, now()), { headers: NO_STORE })
}

/**
 * `{answer: YES|NO, note?}` (note ≤ 280, only Yoyo reads it) → `200 {id,
 * requesterName, state: "answered"}`. Once only: `409 already_answered`; after
 * the request was sorted or its deadline passed: `409 closed`.
 */
export async function POST(request: Request, ctx: RouteContext<'/api/v1/confirmations/[id]'>) {
  const user = await requireMember(request)
  if (user instanceof Response) return user

  const { id } = await ctx.params
  const parsed = parseAnswer(await request.json().catch(() => null))
  if (!parsed.ok) {
    return Response.json(
      { error: 'invalid_body', message: 'Choose yes or no; a note can be up to 280 characters.' },
      { status: 400, headers: NO_STORE },
    )
  }

  const at = now()
  const result = await answerConfirmation(user.id, id, parsed.body, at)
  if (!result.ok) return Response.json({ error: result.error }, { status: result.status, headers: NO_STORE })

  // Handing over builds Yoyo's card (S7.3, a model call), so it runs after the
  // response. A failure before the status update leaves it CONFIRMING for the
  // deadline cron; one after it needs the WITH_OWNER-without-card sweep (ADR 0094).
  after(async () => {
    try {
      await maybeHandToOwner(result.requestId, at)
    } catch (error) {
      console.error('confirmations: hand-over failed', result.requestId, error)
    }
  })
  return Response.json(result.confirmation, { headers: NO_STORE })
}
