import { z } from 'zod'
import { prisma } from '@/lib/db'
import { requireSignedIn } from '@/lib/authz'
import { getSettings } from '@/lib/settings'
import { now } from '@/lib/clock'
import { acceptTerms } from '@/lib/terms'
import { ME_SELECT, meDto } from '@/lib/dto'

const Body = z.object({ version: z.number().int() })

const NO_STORE = { 'cache-control': 'private, no-store' }

/**
 * Accepts the studio + platform terms at `{version}` (ADR 0034) and answers
 * with `meDto`, so the client can render the next stage without a second
 * round trip. The version must be the current one: a client that showed older
 * text gets `409 terms_changed` with the version to fetch and show instead.
 * A caller with no name yet gets `409 needs_name` and nothing is stored.
 */
export async function POST(request: Request) {
  const user = await requireSignedIn(request)
  if (user instanceof Response) return user

  const parsed = Body.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return Response.json(
      { error: 'invalid_version', message: 'Something went wrong. Please reload the terms and try again.' },
      { status: 400, headers: NO_STORE },
    )
  }

  // Terms are the first step after sign-in: there is no phone step (ADR 0110).
  const settings = await getSettings()
  if (parsed.data.version !== settings.termsVersion) {
    return Response.json(
      { error: 'terms_changed', version: settings.termsVersion },
      { status: 409, headers: NO_STORE },
    )
  }

  // Nobody is admitted nameless (review of #147): when Apple gave no name the
  // terms screen saves one with PATCH /api/v1/me first (ADR 0110, ux §4.2a).
  // Read from this request's session row, which PATCH has already updated.
  if (!user.name) return Response.json({ error: 'needs_name' }, { status: 409, headers: NO_STORE })

  // A double tap or a racing request writes nothing: acceptTerms keeps the
  // first acceptance time. Either way, answer with the row as it now stands.
  await acceptTerms(user.id, settings.termsVersion, now())
  const me = await prisma.user.findUnique({ where: { id: user.id }, select: ME_SELECT })
  if (!me) return Response.json({ error: 'signed_out' }, { status: 401, headers: NO_STORE })

  return Response.json(meDto(me, settings), { headers: NO_STORE })
}
