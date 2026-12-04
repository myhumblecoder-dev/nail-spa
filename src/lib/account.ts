import { prisma } from '@/lib/db'
import { ME_SELECT, type MeUser } from '@/lib/dto'

/**
 * Sets the caller's name (PATCH /api/v1/me). Null when the account was
 * deleted meanwhile: the update is conditional on the row not being a
 * tombstone, and an UPDATE that waits on a deletion's row lock re-checks that
 * condition once the deletion commits, so a name is never written back.
 */
export async function renameAccount(userId: string, name: string): Promise<MeUser | null> {
  const { count } = await prisma.user.updateMany({ where: { id: userId, status: { not: 'DELETED' } }, data: { name } })
  if (count === 0) return null
  return prisma.user.findUnique({ where: { id: userId }, select: ME_SELECT })
}
