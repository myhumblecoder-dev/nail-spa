import type { Prisma } from '@prisma/client'

/**
 * Inside `tx`: share-locks the user's row and says whether they still exist
 * as a person (not a deleted tombstone).
 *
 * For writes that add something of the user's (a message, a device, a vouch
 * note, a join request). An insert only takes a KEY SHARE lock on the user
 * through its foreign key, which account deletion's FOR NO KEY UPDATE does
 * not block, so without this a write racing a deletion could land after the
 * deletion's wipe and outlive it. FOR SHARE does conflict: the write waits
 * for the deletion to commit, then reads DELETED and refuses. Writes by the
 * same user don't block each other (shares are compatible).
 */
export async function lockLiveUser(tx: Prisma.TransactionClient, userId: string): Promise<boolean> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "User" WHERE "id" = ${userId} AND "status" <> 'DELETED' FOR SHARE`
  return rows.length > 0
}

/**
 * Like lockLiveUser, but FOR NO KEY UPDATE: for a write that then updates the
 * user row itself (a join request counts itself on it, ADR 0119). Two share
 * locks that both go on to update the row would deadlock; taking the update
 * lock first serialises a double tap, a withdraw and a resend on the user row
 * instead. It conflicts with account deletion's lock the same way, so a write
 * racing a deletion waits, reads DELETED and refuses.
 */
export async function lockLiveUserForWrite(tx: Prisma.TransactionClient, userId: string): Promise<boolean> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "User" WHERE "id" = ${userId} AND "status" <> 'DELETED' FOR NO KEY UPDATE`
  return rows.length > 0
}
