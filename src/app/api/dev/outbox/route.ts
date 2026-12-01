import { devOnly } from '@/lib/devTools'
import { clear, list } from '@/lib/outbox'

/**
 * Dev only: the fake texts, pushes and codes, newest first, optionally for one
 * recipient (`?to=%2B15555550101`). 404 outside local dev (ADR 0058).
 */
export const GET = devOnly(async (request: Request) => {
  const raw = new URL(request.url).searchParams.get('to')
  // An unencoded "+15555550101" arrives as " 15555550101" (a query string's
  // "+" means space); phone numbers never start with a space, so restore it.
  const to = raw === null ? undefined : raw.replace(/^ /, '+')
  return Response.json({ entries: list({ to }) })
})

/** Dev only: empties the outbox. */
export const DELETE = devOnly(async () => {
  clear()
  return new Response(null, { status: 204 })
})
