import { prisma } from '@/lib/db'
import { requireSignedIn } from '@/lib/authz'
import { getSettings } from '@/lib/settings'
import { ME_SELECT, meDto } from '@/lib/dto'

/**
 * Who I am and which screen to show: `meDto`. Any stage, so a newcomer, a
 * requester and a removed member all get their stage (ADR 0032); a removed
 * member gets `removed` here, not 403 (ADR 0074).
 */
export async function GET(request: Request) {
  const caller = await requireSignedIn(request, { allowRemoved: true })
  if (caller instanceof Response) return caller

  // Re-read through the DTO's select rather than reuse the session's full row.
  const [user, settings] = await Promise.all([
    prisma.user.findUnique({ where: { id: caller.id }, select: ME_SELECT }),
    getSettings(),
  ])
  if (!user) return Response.json({ error: 'signed_out' }, { status: 401 })

  return Response.json(meDto(user, settings), { headers: { 'cache-control': 'private, no-store' } })
}
