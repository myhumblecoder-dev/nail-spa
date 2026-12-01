import { prisma } from '@/lib/db'

/**
 * Records that `userId` accepted terms `version` at `at` (ADR 0034). True if
 * this call wrote it; false if the row was already on that version.
 *
 * The first acceptance time of a version is the record that matters, so a
 * repeat must not move it. The check is in the WHERE, not on a copy of the row
 * read earlier: two requests racing past such a read would both write and the
 * later time would win. NULL is named because `termsVersion <> v` is not true
 * for NULL in SQL.
 */
export async function acceptTerms(userId: string, version: number, at: Date): Promise<boolean> {
  const { count } = await prisma.user.updateMany({
    where: { id: userId, OR: [{ termsVersion: null }, { termsVersion: { not: version } }] },
    data: { termsVersion: version, termsAcceptedAt: at },
  })
  return count === 1
}
