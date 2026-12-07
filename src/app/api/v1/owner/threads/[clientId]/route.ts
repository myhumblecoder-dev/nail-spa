import { requireOwner } from '@/lib/authz'
import { INVALID_BODY, MessageBody, ownerReply, ownerThread } from '@/lib/messages'

const NO_STORE = { 'cache-control': 'private, no-store' }

/**
 * One client's thread → `{client: {id, name, canReply}, messages, hasMore}`,
 * newest last, 50 a page; `?before=<id>` for older ones. Marks the client's
 * messages read. Not a client → 404 `not_found`.
 */
export async function GET(request: Request, ctx: RouteContext<'/api/v1/owner/threads/[clientId]'>) {
  const user = await requireOwner(request)
  if (user instanceof Response) return user

  const { clientId } = await ctx.params
  const before = new URL(request.url).searchParams.get('before') ?? undefined
  const result = await ownerThread(clientId, before)
  if (!result.ok) {
    return Response.json({ error: result.error, message: result.message }, { status: result.status, headers: NO_STORE })
  }
  return Response.json(result.thread, { headers: NO_STORE })
}

/**
 * Yoyo's reply `{body}` → `201 {message}`; the client gets a push when they
 * have a device, and the reply itself is in their thread either way (ADR 0110).
 * A removed or deleted client's thread is read-only: `409 client_inactive`.
 */
export async function POST(request: Request, ctx: RouteContext<'/api/v1/owner/threads/[clientId]'>) {
  const user = await requireOwner(request)
  if (user instanceof Response) return user

  const parsed = MessageBody.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return Response.json(INVALID_BODY, { status: 400 })

  const { clientId } = await ctx.params
  const result = await ownerReply(clientId, parsed.data.body)
  if (!result.ok) return Response.json({ error: result.error, message: result.message }, { status: result.status })
  return Response.json({ message: result.message }, { status: 201 })
}
