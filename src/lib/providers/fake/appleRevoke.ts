import { record } from '@/lib/outbox'
import type { AppleRevokeProvider } from '../types'

/** Any other code "revokes"; this one fails as an expired code would, so the failure path runs locally. */
export const FAKE_REVOKE_FAIL_CODE = 'fail'

export const fakeAppleRevoke: AppleRevokeProvider = {
  async revoke(authorizationCode) {
    if (authorizationCode === FAKE_REVOKE_FAIL_CODE) {
      console.info('[fake apple revoke] refused: invalid_grant')
      return { ok: false, error: 'token_invalid_grant' }
    }
    console.info('[fake apple revoke] Apple tokens revoked')
    record({ kind: 'revoke', to: 'appleid.apple.com', body: 'Sign in with Apple tokens revoked' })
    return { ok: true }
  },
}
