import { isIP } from 'node:net'
import { prisma } from '@/lib/db'

// Fixed windows counted in Postgres (ADR 0038, architecture §8.1): no Redis
// for a handful of counters, and an in-memory count would be per serverless
// instance. Fixed windows allow a burst at the edge; at this scale that is fine.

const HOUR = 60 * 60 * 1000

/** `signin:ip:<ip>`, 30 an hour: every native sign-in attempt, good token or not. */
export const SIGNIN_LIMIT = { limit: 30, windowMs: HOUR, key: (ip: string) => `signin:ip:${ip}` }

/**
 * The sign-in limit to apply: SIGNIN_LIMIT's 30, or 300 when dev tools are on.
 * A full local iOS UI suite signs in from one IP about 30 times an hour (#179);
 * the caller passes `devToolsEnabled()`, the one switch, so every production
 * build keeps 30 (ADR 0058).
 */
export function signInLimit(devTools: boolean): number {
  return devTools ? 300 : SIGNIN_LIMIT.limit
}

/**
 * `join-request:ip:<ip>`, 20 a day. Never refused out loud (ADR 0037): an
 * attempt over the limit still gets the same 202 and is stored FILTERED.
 * 20, not 5, so a shared home or office IP does not filter honest requesters
 * for good (one request per account); guessing still costs a verified phone
 * per attempt (ADR 0087).
 */
export const JOIN_REQUEST_LIMIT = { limit: 20, windowMs: 24 * HOUR, key: (ip: string) => `join-request:ip:${ip}` }

/**
 * `invite-preview:ip:<ip>`, 30 an hour, shared by `POST /api/v1/invites/preview`
 * and the `/i/[code]` page. A code is 128 random bits, so this is not what
 * keeps codes secret; it only caps load.
 */
export const INVITE_PREVIEW_LIMIT = { limit: 30, windowMs: HOUR, key: (ip: string) => `invite-preview:ip:${ip}` }

/** No limit's window is longer than a day, so a window that started a day ago is over. */
export const LONGEST_WINDOW_MS = 24 * HOUR

/**
 * The cron's `rateLimitCleanup` (architecture §6.2): drops every window that
 * started more than LONGEST_WINDOW_MS ago, all of which are over, so no live
 * count is ever reset. One delete; safe to run twice or at once.
 */
export async function expireWindows(now: Date): Promise<number> {
  const { count } = await prisma.rateLimit.deleteMany({
    where: { windowStart: { lt: new Date(now.getTime() - LONGEST_WINDOW_MS) } },
  })
  return count
}

export function windowStart(now: Date, windowMs: number): Date {
  return new Date(Math.floor(now.getTime() / windowMs) * windowMs)
}

/**
 * Counts one hit on `key` in the window holding `now`, then says whether it
 * is within `limit`. The hit is counted even when refused, so hammering past
 * the limit keeps the window full. One upsert, which Prisma runs as a single
 * INSERT … ON CONFLICT, so concurrent hits never lose a count.
 */
export async function hit(key: string, limit: number, windowMs: number, now: Date) {
  // The cron deletes windows older than this; a longer one would be reset mid-window.
  if (windowMs > LONGEST_WINDOW_MS) throw new Error(`rate limit window ${windowMs}ms is longer than the cleanup keeps`)
  const start = windowStart(now, windowMs)
  const { count } = await prisma.rateLimit.upsert({
    where: { key_windowStart: { key, windowStart: start } },
    create: { key, windowStart: start, count: 1 },
    update: { count: { increment: 1 } },
    select: { count: true },
  })
  return { allowed: count <= limit, count, resetAt: new Date(start.getTime() + windowMs) }
}

const MAX_IP_LENGTH = 64

/**
 * The caller's IP: `x-forwarded-for`'s first hop, which Vercel sets. Anything
 * that is not a plain IPv4/IPv6 address (or is absurdly long) counts as
 * "unknown", as does a missing header (local curl): the value becomes part of
 * a key, so a sender must not be able to mint a fresh bucket per request.
 */
export function clientIp(request: Request): string {
  const first = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? ''
  return first.length <= MAX_IP_LENGTH && isIP(first) !== 0 ? first : 'unknown'
}
