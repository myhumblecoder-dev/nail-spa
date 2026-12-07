import { z } from 'zod'
import { devOnly } from '@/lib/devTools'
import { EVENTS, notify, type NotifyEvent } from '@/lib/notify'

const Body = z.object({
  // A user id. There is no phone recipient: nothing is sent to a bare number (ADR 0110).
  to: z.string().min(1),
  event: z.string().refine((e): e is NotifyEvent => Object.hasOwn(EVENTS, e)),
  key: z.string().min(1),
  data: z.record(z.string(), z.unknown()).default({}),
})

/**
 * Dev only: runs the real `notify()` inside the dev server, so a send made by
 * server code lands in *this* process's outbox (`/dev/outbox`) — a `pnpm tsx`
 * script has its own outbox (architecture §14.5). Same ledger, same keys:
 * posting one key twice sends once. 404 outside local dev (ADR 0058).
 *
 *   curl -s -X POST localhost:3000/api/dev/notify -H 'content-type: application/json' \
 *     -d '{"to":"persona_l1","event":"message_from_owner","key":"t1","data":{"text":"Hi"}}'
 */
export const POST = devOnly(async (request: Request) => {
  const parsed = Body.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return Response.json({ error: 'invalid_body' }, { status: 400 })

  const { to, event, key, data } = parsed.data
  try {
    // The event's data shape is not checked here: a dev who sends the wrong
    // fields gets notify's own error back, before any key is claimed.
    const result = await notify(to, event as NotifyEvent, { key, data: data as never })
    return Response.json(result)
  } catch (error) {
    console.warn(`[dev notify] ${event}: ${(error as Error).message}`)
    return Response.json({ error: 'notify_failed', message: (error as Error).message }, { status: 400 })
  }
})
