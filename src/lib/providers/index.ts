import { fakeLlm } from './fake/llm'
import { fakePush } from './fake/push'
import { fakeSms } from './fake/sms'
import { fakeVerify } from './fake/verify'
import { anthropicLlm } from './anthropic'
import { apnsPush, twilioSms, twilioVerify } from './real'
import type { Providers } from './types'

export type * from './types'

type Env = Record<string, string | undefined>

/**
 * Reads one selector. Fake is the default outside production, real inside it,
 * and a fake in production throws: a misconfigured production must fail
 * loudly, not quietly text nobody (ADR 0056). An unknown value throws too,
 * rather than guessing what a typo meant.
 */
function isFake(env: Env, name: string, real: string, label: string): boolean {
  const production = env.NODE_ENV === 'production'
  const value = env[name]?.trim() || (production ? real : 'fake')

  if (value === 'fake') {
    if (production) throw new Error(`fake ${label} provider is not allowed in production`)
    return true
  }
  if (value === real) return false
  throw new Error(`${name} must be "fake" or "${real}", got "${value}"`)
}

/** Chooses each provider from `SMS_PROVIDER` / `PUSH_PROVIDER` / `LLM_PROVIDER`. */
export function selectProviders(env: Env): Providers {
  // Verify and texts are both Twilio, so one switch covers both.
  const fakeTwilio = isFake(env, 'SMS_PROVIDER', 'twilio', 'SMS')
  const fakeApns = isFake(env, 'PUSH_PROVIDER', 'apns', 'push')
  const fakeAnthropic = isFake(env, 'LLM_PROVIDER', 'anthropic', 'LLM')

  return {
    verify: fakeTwilio ? fakeVerify : twilioVerify,
    sms: fakeTwilio ? fakeSms : twilioSms,
    push: fakeApns ? fakePush : apnsPush,
    llm: fakeAnthropic ? fakeLlm : anthropicLlm,
  }
}

// Chosen once, when the module loads, so a bad production config throws at
// startup (src/instrumentation.ts imports this module on server start) instead
// of on the first send.
const providers = selectProviders(process.env)

export function getProviders(): Providers {
  return providers
}
