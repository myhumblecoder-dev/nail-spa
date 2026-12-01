import type { LlmProvider, PushProvider, SmsProvider, VerifyProvider } from './types'

// Placeholders for the real providers until their stories land: Twilio Verify
// and Messaging (S11.1), APNs (S11.6, wrapping src/lib/push.ts), Anthropic
// (S7.3). They throw only when used, so a production deploy still starts and
// every route that doesn't send keeps working.

function notConfigured(what: string, story: string): never {
  throw new Error(`${what} provider not configured (${story})`)
}

export const twilioVerify: VerifyProvider = {
  async startVerification() {
    return notConfigured('Twilio Verify', 'S11.1')
  },
  async checkVerification() {
    return notConfigured('Twilio Verify', 'S11.1')
  },
}

export const twilioSms: SmsProvider = {
  async sendText() {
    return notConfigured('Twilio SMS', 'S11.1')
  },
}

export const apnsPush: PushProvider = {
  async sendPush() {
    return notConfigured('APNs push', 'S11.6')
  },
}

export const anthropicLlm: LlmProvider = {
  async complete() {
    return notConfigured('Anthropic LLM', 'S7.3')
  },
}
