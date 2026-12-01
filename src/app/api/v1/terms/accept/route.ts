import { z } from 'zod'
import { prisma } from '@/lib/db'
import { requireSignedIn } from '@/lib/authz'
import { getSettings } from '@/lib/settings'
import { now } from '@/lib/clock'
import { ME_SELECT, meDto } from '@/lib/dto'

const Body = z.object({ version: z.number().int() })

const NO_STORE = { 'cache-control': 'private, no-store' }

/**
 * Accepts the studio + platform terms at `{version}` (ADR 0034) and answers
 * with `meDto`, so the client can render the next stage without a second
 * round trip. The version must be the current one: a client that showed older
 * text gets `409 terms_changed` with the version to fetch and show instead.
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

  // Order follows the PRD: phone, then terms (architecture §2.5).
  if (!user.phoneVerifiedAt) return Response.json({ error: 'needs_phone' }, { status: 409, headers: NO_STORE })

  const settings = await getSettings()
  if (parsed.data.version !== settings.termsVersion) {
    return Response.json(
      { error: 'terms_changed', version: settings.termsVersion },
      { status: 409, headers: NO_STORE },
    )
  }

  // Accepting the version already on record is a double tap: keep the
  // original acceptance time, which is the record that matters.
  const me =
    user.termsVersion === settings.termsVersion
      ? await prisma.user.findUnique({ where: { id: user.id }, select: ME_SELECT })
      : await prisma.user.update({
          where: { id: user.id },
          data: { termsVersion: settings.termsVersion, termsAcceptedAt: now() },
          select: ME_SELECT,
        })
  if (!me) return Response.json({ error: 'signed_out' }, { status: 401, headers: NO_STORE })

  return Response.json(meDto(me, settings), { headers: NO_STORE })
}
