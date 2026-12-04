import { prisma } from '@/lib/db'
import { lockLiveUser } from '@/lib/liveUser'

/**
 * Registers (or rebinds) an APNs device token.
 *
 * Upsert by token rather than create: iOS reissues the same token on every
 * launch, and a device signed into a different account must move to that
 * account rather than collide on the unique ("phone wins").
 */
export async function registerDeviceToken(userId: string, token: string, platform = 'ios') {
  // Null for a deleted account: checked under a share lock so a registration
  // racing the deletion can't outlive its wipe (lockLiveUser).
  return prisma.$transaction(async (tx) => {
    if (!(await lockLiveUser(tx, userId))) return null
    return tx.deviceToken.upsert({
      where: { token },
      create: { token, userId, platform },
      update: { userId, platform },
    })
  })
}

export async function unregisterDeviceToken(token: string) {
  const { count } = await prisma.deviceToken.deleteMany({ where: { token } })
  return count
}

export async function listDeviceTokens(userId: string) {
  return prisma.deviceToken.findMany({ where: { userId } })
}
