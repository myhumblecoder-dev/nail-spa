import { connect as http2Connect, type ClientHttp2Session } from 'node:http2'
import { ApnsSendError, readApnsConfig, sendPushNotification } from '@/lib/push'
import type { PushProvider } from './types'

// The real push provider (ADR 0050, ADR 0112): src/lib/push.ts over HTTP/2,
// to the APNs host each device token belongs to.
//
// It never throws. Every outcome is a SendPushResult whose `error` is a short
// code safe to store in `Notice.lastError` (Apple's one-word reason, an HTTP
// status, `not_configured`, `key_invalid`, `timeout` or `network`), never a
// device token or the key. A missing variable is `not_configured` on that send
// only: the server keeps starting and every route that doesn't push keeps
// working, and the production build is what refuses to ship without them
// (scripts/vercel-build.mjs, architecture §8.5).

type Deps = {
  env: Record<string, string | undefined>
  /** Real milliseconds since the epoch: Apple checks the token's `iat` against real time. */
  now: () => number
  connect: (authority: string) => ClientHttp2Session
  timeoutMs?: number
}

export function createApnsPush(deps: Deps): PushProvider {
  return {
    async sendPush(device, message) {
      const config = readApnsConfig(deps.env)
      if (!config) return { ok: false, unregistered: false, error: 'not_configured' }

      try {
        const result = await sendPushNotification(device, message, {
          config,
          now: deps.now(),
          connect: deps.connect,
          timeoutMs: deps.timeoutMs,
        })
        if (result.ok) return { ok: true, unregistered: false }
        return { ok: false, unregistered: result.unregistered, error: result.reason ?? String(result.status) }
      } catch (error) {
        return { ok: false, unregistered: false, error: error instanceof ApnsSendError ? error.code : 'network' }
      }
    },
  }
}

export const apnsPush: PushProvider = createApnsPush({
  // Read on each send, so a variable set after start is picked up.
  get env() {
    return process.env
  },
  now: () => Date.now(),
  connect: (authority) => http2Connect(authority),
})
