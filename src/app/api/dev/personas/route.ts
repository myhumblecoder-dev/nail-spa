import { prisma } from '@/lib/db'
import { devOnly } from '@/lib/devTools'
import { getSettings } from '@/lib/settings'
import { ME_SELECT, meDto } from '@/lib/dto'

// The order of the persona table (architecture §14.3): owner first, so a
// picker reads top to bottom like the story of the studio.
const ORDER = [
  'persona_owner',
  'persona_l1',
  'persona_l2',
  'persona_requester',
  'persona_newcomer',
  'persona_removed',
  'persona_demo',
]
const rank = (id: string) => (ORDER.includes(id) ? ORDER.indexOf(id) : ORDER.length)

/**
 * Dev only: the seeded personas as `[{id, name, stage}]`, for the iOS picker
 * and the web `/dev` page. Stage is computed exactly as `/me` computes it.
 * 404 outside local dev (ADR 0058).
 */
export const GET = devOnly(async () => {
  const [users, settings] = await Promise.all([
    prisma.user.findMany({ where: { id: { startsWith: 'persona_' } }, select: ME_SELECT }),
    getSettings(),
  ])

  const personas = users
    .map((u) => ({ id: u.id, name: u.name, stage: meDto(u, settings).stage }))
    .sort((a, b) => rank(a.id) - rank(b.id) || a.id.localeCompare(b.id))

  return Response.json(personas)
})
