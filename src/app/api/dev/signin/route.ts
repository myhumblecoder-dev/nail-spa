import { z } from 'zod'
import { prisma } from '@/lib/db'
import { devOnly } from '@/lib/devTools'
import { createBearerSession, sessionCookie } from '@/lib/apiAuth'

const Body = z.object({ persona: z.string() })

/**
 * Dev only: signs in as a seeded persona with an ordinary Session. Answers
 * `{token}` for iOS and sets the session cookie (`sessionCookie`) for the website. Only ids starting
 * `persona_` — ids only the seed creates — so this can never sign in as a real
 * user, even locally. 404 outside local dev (ADR 0058).
 */
export const POST = devOnly(async (request: Request) => {
  const parsed = Body.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return Response.json({ error: 'invalid_persona' }, { status: 400 })

  const { persona } = parsed.data
  if (!persona.startsWith('persona_')) return Response.json({ error: 'unknown_persona' }, { status: 400 })

  const user = await prisma.user.findUnique({ where: { id: persona }, select: { id: true, status: true } })
  // Not seeded yet (`pnpm db:seed`), or the persona deleted their account: a
  // tombstone's session would authenticate nothing anyway (ADR 0040).
  if (!user || user.status === 'DELETED') return Response.json({ error: 'unknown_persona' }, { status: 404 })

  const { sessionToken } = await createBearerSession(user.id)
  return Response.json({ token: sessionToken }, { headers: { 'set-cookie': sessionCookie(sessionToken) } })
})
