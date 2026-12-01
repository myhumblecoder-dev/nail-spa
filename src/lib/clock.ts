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
      const ms = Date.parse(devNow)
      // A typo here would otherwise silently test against the real time.
      if (Number.isNaN(ms)) throw new Error(`DEV_NOW is not a valid instant: ${devNow}`)
      return new Date(ms)
    }
  }
  return new Date()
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
