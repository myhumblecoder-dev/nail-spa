import { devToolsEnabled } from '@/lib/devTools'

// The only source of "now" (ADR 0044). Rules in src/lib take `now` as an
// argument; routes and the cron get it from here, so a developer can move the
// clock to 17:05 the evening before a booking and watch the reminder go out.

// On globalThis so the override survives Next's hot reload re-evaluating this
// module. It is per process: restarting the dev server resets it.
const store = globalThis as unknown as { __nailSpaClockOverride?: number }

export function now(): Date {
  if (devToolsEnabled()) {
    if (store.__nailSpaClockOverride !== undefined) return new Date(store.__nailSpaClockOverride)

    const devNow = process.env.DEV_NOW
    if (devNow) {
      const instant = parseInstant(devNow)
      // A typo here would otherwise silently test against the real time.
      if (!instant) throw new Error(`DEV_NOW is not a valid instant: ${devNow}`)
      return instant
    }
  }
  return new Date()
}

// An explicit offset or Z is required: "2026-12-01T17:05:00" alone would be
// read in the host's zone, which is exactly the ambiguity the studio-time
// rules exist to avoid.
const INSTANT_WITH_ZONE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/

/**
 * Parses a dev clock setting (`DEV_NOW` or `POST /api/dev/clock`): an ISO
 * instant with an explicit offset or `Z`. Null if it has no zone or is not a
 * real instant.
 */
export function parseInstant(value: string): Date | null {
  if (!INSTANT_WITH_ZONE.test(value)) return null
  const ms = Date.parse(value)
  return Number.isNaN(ms) ? null : new Date(ms)
}

/** Dev only: fixes the clock at `instant` until `resetNow()`. Ignored by `now()` outside dev. */
export function setNow(instant: Date): void {
  const ms = instant.getTime()
  if (Number.isNaN(ms)) throw new Error('setNow needs a valid Date')
  store.__nailSpaClockOverride = ms
}

/** Drops the runtime override; `now()` falls back to `DEV_NOW`, then the real time. */
export function resetNow(): void {
  delete store.__nailSpaClockOverride
}
