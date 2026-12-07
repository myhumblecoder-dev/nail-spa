import { z } from 'zod'
import { devOnly } from '@/lib/devTools'
import { now, setNow, resetNow, parseInstant } from '@/lib/clock'

const Body = z.union([z.object({ now: z.string() }), z.object({ reset: z.literal(true) })])

/**
 * Dev only: `{now}` fixes the server's clock at that instant until
 * `{reset: true}`. Answers `{now}` with the clock's instant after the change.
 * The instant needs an explicit offset or Z, as `DEV_NOW` does (`parseInstant`).
 * 404 outside local dev (ADR 0058).
 */
export const POST = devOnly(async (request: Request) => {
  const parsed = Body.safeParse(await request.json().catch(() => null))
  const instant = parsed.success && 'now' in parsed.data ? parseInstant(parsed.data.now) : null
  if (!parsed.success || ('now' in parsed.data && !instant)) {
    return Response.json({ error: 'invalid_now' }, { status: 400 })
  }

  if (instant) setNow(instant)
  else resetNow()

  return Response.json({ now: now().toISOString() })
})
