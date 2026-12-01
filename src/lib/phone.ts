import { normalizePhone } from '@/lib/membership'
import { hit } from '@/lib/rateLimit'
import { personName as sharedPersonName } from '@/lib/personName'

/**
 * The caller's own phone, as a client screen may show it: the last four
 * digits only. A full number in a response is one screenshot from being
 * someone else's (PRD §10). Normalisation lives in membership.ts.
 */
export function maskPhone(phone: string | null): string | null {
  if (!phone) return null
  const last4 = phone.replace(/\D/g, '').slice(-4)
  return phone.startsWith('+1') && phone.length === 12 ? `•••-•••-${last4}` : `••• ${last4}`
}

// ---- The phone step (POST /api/v1/phone/start and /check) ------------------

/**
 * A US number in E.164, or null. v1 is US only (ADR 0033, Twilio geo
 * permissions): refusing anything else here keeps a code send from ever being
 * attempted abroad. The normalising itself is membership.normalizePhone's.
 */
export function usPhone(input: unknown): string | null {
  if (typeof input !== 'string') return null
  const phone = normalizePhone(input)
  return phone && /^\+1\d{10}$/.test(phone) ? phone : null
}

/**
 * The name typed at the phone step, 1–60 characters. It becomes the inviter's
 * name in invite texts, so it follows the shared rule for anything quoted in
 * a text (src/lib/personName.ts): no links, digits or line breaks.
 */
export function personName(input: unknown): string | null {
  return sharedPersonName(input, { min: 1 })
}

/** Twilio Verify codes are 4–10 digits; anything else cannot be one, so it is not sent on. */
export function codeShaped(input: unknown): input is string {
  return typeof input === 'string' && /^\d{4,10}$/.test(input)
}

export type Limit = { key: string; limit: number; windowMs: number }
type LimitIds = { userId: string; phoneHmac: string; ip: string }

const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/**
 * Code sends (architecture §8.1). Texts cost money, so every bucket is a
 * cap on spend. The per-user hour and day windows get distinct keys: a
 * RateLimit row is (key, windowStart), and at midnight UTC both windows start
 * at the same instant. The number is keyed by its HMAC, so the table never
 * holds a phone number.
 *
 * The per-number bucket is the one a stranger can fill for someone else's
 * number, so it is short (ADR 0086): a lockout lasts at most ten minutes.
 */
export function phoneStartLimits({ userId, phoneHmac, ip }: LimitIds): Limit[] {
  return [
    { key: `phone-start:user:${userId}:hour`, limit: 5, windowMs: HOUR },
    { key: `phone-start:user:${userId}:day`, limit: 10, windowMs: DAY },
    { key: `phone-start:phone:${phoneHmac}`, limit: 3, windowMs: 10 * MINUTE },
    { key: `phone-start:ip:${ip}`, limit: 20, windowMs: DAY },
  ]
}

/**
 * Code attempts (ADR 0086). Five guesses per user and number per ten minutes
 * (a code's life) stands in for "attempts per code"; the per-IP bucket slows
 * guessing spread across accounts. There is deliberately no bucket keyed by
 * the number alone: anyone could fill it and lock the owner of the number
 * out. Guessing across accounts at one live code is capped by Twilio Verify's
 * own max attempts per verification (5, set on the service, S11.6).
 */
export function phoneCheckLimits({ userId, phoneHmac, ip }: LimitIds): Limit[] {
  return [
    { key: `phone-check:user:${userId}:phone:${phoneHmac}`, limit: 5, windowMs: 10 * MINUTE },
    { key: `phone-check:ip:${ip}`, limit: 50, windowMs: DAY },
  ]
}

/**
 * Counts one hit on every bucket, then says whether all allowed it. Every
 * key is counted even when one is already over, so which bucket refused
 * cannot be learnt from which counters moved.
 */
export async function withinLimits(limits: Limit[], now: Date): Promise<boolean> {
  const results = await Promise.all(limits.map((l) => hit(l.key, l.limit, l.windowMs, now)))
  return results.every((r) => r.allowed)
}
