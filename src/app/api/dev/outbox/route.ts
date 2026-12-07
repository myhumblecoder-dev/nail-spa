import { devOnly } from '@/lib/devTools'
import { clear, list } from '@/lib/outbox'

/**
 * Dev only: the fake pushes and Apple revokes, newest first, optionally for
 * one recipient (`?to=dev-owner-device`). 404 outside local dev (ADR 0058).
 */
export const GET = devOnly(async (request: Request) => {
  const to = new URL(request.url).searchParams.get('to') ?? undefined
  return Response.json({ entries: list({ to }) })
})

/** Dev only: empties the outbox. */
export const DELETE = devOnly(async () => {
  clear()
  return new Response(null, { status: 204 })
})
