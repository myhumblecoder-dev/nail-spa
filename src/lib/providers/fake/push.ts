import { record } from '@/lib/outbox'
import { apnsPayload } from '../apnsPayload'
import type { PushProvider } from '../types'
import { simctlPush } from './simctl'

const DEFAULT_BUNDLE_ID = 'dev.myhumblecoder.nailspa'

/**
 * Any other token "delivers"; this one is answered as APNs answers a deleted
 * app (410 Unregistered), so the dead-token path (notify() deletes the row)
 * runs locally. Hex, so it registers through POST /api/v1/devices.
 */
export const FAKE_PUSH_UNREGISTERED_TOKEN = 'dead'.repeat(16)

/**
 * Every send to this token fails and the token stays, so the Notice stays
 * `failed` and the tick's retry can be watched locally: add a good token to
 * see the retry go out, or keep only this one to see it given up (ADR 0117).
 */
export const FAKE_PUSH_FAILING_TOKEN = 'fa11'.repeat(16)

export const fakePush: PushProvider = {
  async sendPush(device, message) {
    if (device.token === FAKE_PUSH_UNREGISTERED_TOKEN) {
      console.info('[fake push] 410 Unregistered')
      return { ok: false, unregistered: true, error: 'Unregistered' }
    }
    if (device.token === FAKE_PUSH_FAILING_TOKEN) {
      console.info('[fake push] refused (failing token)')
      return { ok: false, unregistered: false, error: 'fake_failure' }
    }
    console.info(`[fake push] ${device.token} → ${message.route}: ${message.title}: ${message.body}`)
    record({ kind: 'push', to: device.token, body: `${message.title}: ${message.body}`, route: message.route })

    if (process.env.SIM_PUSH === '1') {
      const bundleId = process.env.APNS_BUNDLE_ID || DEFAULT_BUNDLE_ID
      try {
        await simctlPush(bundleId, apnsPayload(message))
      } catch (error) {
        // No Simulator booted is normal; the outbox already has the push, and
        // a flow must not fail because a developer closed the Simulator.
        console.warn(`[fake push] SIM_PUSH=1 but simctl push failed: ${(error as Error).message}`)
      }
    }

    return { ok: true, unregistered: false }
  },
}
