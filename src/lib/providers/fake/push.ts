import { record } from '@/lib/outbox'
import { apnsPayload } from '../apnsPayload'
import type { PushProvider } from '../types'
import { simctlPush } from './simctl'

const DEFAULT_BUNDLE_ID = 'dev.myhumblecoder.nailspa'

export const fakePush: PushProvider = {
  async sendPush(device, message) {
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
