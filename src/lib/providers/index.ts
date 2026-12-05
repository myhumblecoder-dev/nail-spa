import { fakePush } from './fake/push'
import { fakeAppleRevoke } from './fake/appleRevoke'
import { appleRevoke } from './appleRevoke'
import { apnsPush } from './apns'
import { fakeEmail } from './fake/email'
import { resendEmail } from './resend'
import type { Providers } from './types'

export type * from './types'

type Env = Record<string, string | undefined>

/**
 * Reads one selector. Fake is the default outside production, real inside it,
 * and a fake in production throws: a misconfigured production must fail
 * loudly, not quietly notify nobody (ADR 0056). An unknown value throws too,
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

/**
 * Chooses each provider from `PUSH_PROVIDER` / `APPLE_REVOKE_PROVIDER` /
 * `EMAIL_PROVIDER` (ADR 0114).
 * There are no texts or codes (ADR 0110) and no model (ADR 0111), so a
 * leftover `SMS_PROVIDER` or `LLM_PROVIDER` is not read: an old value in an
 * environment must not stop the server starting.
 */
export function selectProviders(env: Env): Providers {
  const fakeApns = isFake(env, 'PUSH_PROVIDER', 'apns', 'push')
  const fakeApple = isFake(env, 'APPLE_REVOKE_PROVIDER', 'apple', 'Apple revoke')
  const fakeMail = isFake(env, 'EMAIL_PROVIDER', 'resend', 'email')

  return {
    push: fakeApns ? fakePush : apnsPush,
    appleRevoke: fakeApple ? fakeAppleRevoke : appleRevoke,
    email: fakeMail ? fakeEmail : resendEmail,
  }
}

// Chosen once, when the module loads, so a bad production config throws at
// startup (src/instrumentation.ts imports this module on server start) instead
// of on the first send.
const providers = selectProviders(process.env)

export function getProviders(): Providers {
  return providers
}
