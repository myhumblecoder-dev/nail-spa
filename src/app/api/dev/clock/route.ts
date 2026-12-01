import { z } from 'zod'
import { devOnly } from '@/lib/devTools'
import { now, setNow, resetNow } from '@/lib/clock'

// An explicit offset or Z is required: "2026-12-01T17:05:00" alone would be
// read in the dev server's host zone, which is exactly the ambiguity the
// studio-time rules exist to avoid.
const INSTANT_WITH_ZONE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/

const Body = z.union([
  z.object({ now: z.string().regex(INSTANT_WITH_ZONE) }),
  z.object({ reset: z.literal(true) }),
])

/**
 * Dev only: `{now}` fixes the server's clock at that instant until
 * `{reset: true}`. Answers `{now}` with the clock's instant after the change.
 * 404 outside local dev (ADR 0058).
 */
export const POST = devOnly(async (request: Request) => {
  const parsed = Body.safeParse(await request.json().catch(() => null))
  const instant = parsed.success && 'now' in parsed.data ? new Date(parsed.data.now) : null
  if (!parsed.success || (instant && Number.isNaN(instant.getTime()))) {
    return Response.json({ error: 'invalid_now' }, { status: 400 })
  }

  if (instant) setNow(instant)
  else resetNow()

  return Response.json({ now: now().toISOString() })
})
