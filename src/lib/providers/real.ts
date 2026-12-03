import type { PushProvider } from './types'

// Placeholder for real APNs push until its story lands (wrapping
// src/lib/push.ts). Twilio is in twilioVerify.ts and twilioSms.ts, Anthropic
// in anthropic.ts. It throws only when used, so a production deploy still
// starts and every route that doesn't push keeps working.

function notConfigured(what: string): never {
  throw new Error(`${what} provider not configured`)
}

export const apnsPush: PushProvider = {
  async sendPush() {
    return notConfigured('APNs push')
  },
}
