import { prisma } from '@/lib/db'
import { lockLiveUser } from '@/lib/liveUser'

/**
 * Which APNs a token belongs to. A Debug build from Xcode gets a `sandbox`
 * token, TestFlight and the App Store a `production` one; each works only on
 * its own host, and the wrong host rejects it (ADR 0050, ADR 0112).
 */
export const APNS_ENVS = ['sandbox', 'production'] as const
export type ApnsEnv = (typeof APNS_ENVS)[number]

export function isApnsEnv(value: unknown): value is ApnsEnv {
  return APNS_ENVS.includes(value as ApnsEnv)
}

/**
 * An APNs device token: 64 hex characters today. The shape is checked but the
 * length is not pinned: Apple has changed it before, and refusing a valid
 * token would silently turn a phone's notifications off (Roughly). Stored
 * lower-cased, so one device is one row however the app formats it.
 */
export const DEVICE_TOKEN_PATTERN = /^[0-9a-fA-F]{32,200}$/

/**
 * Registers (or rebinds) an APNs device token.
 *
 * Upsert by token rather than create: iOS reissues the same token on every
 * launch, and a device signed into a different account must move to that
 * account rather than collide on the unique ("phone wins"). The environment
 * is rewritten too: the same phone moving from a Debug to a TestFlight build
 * changes it.
 */
export async function registerDeviceToken(userId: string, token: string, apnsEnv: ApnsEnv, platform = 'ios') {
  // Null for a deleted account: checked under a share lock so a registration
  // racing the deletion can't outlive its wipe (lockLiveUser).
  return prisma.$transaction(async (tx) => {
    if (!(await lockLiveUser(tx, userId))) return null
    return tx.deviceToken.upsert({
      where: { token },
      create: { token, userId, platform, apnsEnv },
      update: { userId, platform, apnsEnv },
    })
  })
}

/**
 * Deletes the caller's own token. Scoped to the user: a token is not a
 * secret the server can rely on, so knowing one must not unregister someone
 * else's phone. Answers 0, not an error, for a token that is already gone.
 */
export async function unregisterDeviceToken(userId: string, token: string) {
  const { count } = await prisma.deviceToken.deleteMany({ where: { token, userId } })
  return count
}

export async function listDeviceTokens(userId: string) {
  return prisma.deviceToken.findMany({ where: { userId } })
}
