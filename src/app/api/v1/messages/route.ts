import { requireMember } from '@/lib/authz'
import { INVALID_BODY, MessageBody, clientThread, postClientMessage } from '@/lib/messages'

const NO_STORE = { 'cache-control': 'private, no-store' }

// Yoyo has no thread with herself; her side is under owner/threads.
const notAClient = () => Response.json({ error: 'forbidden' }, { status: 403, headers: NO_STORE })

/**
 * The caller's own thread with Yoyo → `{messages, hasMore}`, newest last, 50 a
 * page; `?before=<id>` for older ones. Marks Yoyo's messages read (ADR 0093).
 */
export async function GET(request: Request) {
  const user = await requireMember(request)
  if (user instanceof Response) return user
  if (user.role !== 'CLIENT') return notAClient()

  const before = new URL(request.url).searchParams.get('before') ?? undefined
  const result = await clientThread(user.id, before)
  if (!result.ok) {
    return Response.json(
      { error: result.error, message: "We couldn't load older messages." },
      { status: 400, headers: NO_STORE }
    )
  }
  return Response.json(result.page, { headers: NO_STORE })
}

/** `{body}` (1–2000 characters) → `201 {message}`; Yoyo gets a push (ADR 0093). */
export async function POST(request: Request) {
  const user = await requireMember(request)
  if (user instanceof Response) return user
  if (user.role !== 'CLIENT') return notAClient()

  const parsed = MessageBody.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return Response.json(INVALID_BODY, { status: 400 })

  const message = await postClientMessage(user, parsed.data.body)
  // The account was deleted while this request was in flight.
  if (!message) return Response.json({ error: 'signed_out' }, { status: 401, headers: NO_STORE })
  return Response.json({ message }, { status: 201 })
}
