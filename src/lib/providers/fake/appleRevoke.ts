import { record } from '@/lib/outbox'
import type { AppleRevokeProvider } from '../types'

/** Any other code "revokes"; this one fails as an expired code would, so the failure path runs locally. */
export const FAKE_REVOKE_FAIL_CODE = 'fail'

/**
 * This code stands for one Apple gave to a different Apple ID than the
 * account's (the phone switched IDs), so the `sub_mismatch` path runs locally
 * (#175). Every other code is taken as the account's own.
 */
export const FAKE_REVOKE_OTHER_APPLE_ID_CODE = 'other-apple-id'

export const fakeAppleRevoke: AppleRevokeProvider = {
  async revoke(authorizationCode) {
    if (authorizationCode === FAKE_REVOKE_FAIL_CODE) {
      console.info('[fake apple revoke] refused: invalid_grant')
      return { ok: false, error: 'token_invalid_grant' }
    }
    if (authorizationCode === FAKE_REVOKE_OTHER_APPLE_ID_CODE) {
      console.info('[fake apple revoke] not revoked: the code is another Apple ID’s')
      return { ok: false, error: 'sub_mismatch' }
    }
    console.info('[fake apple revoke] Apple tokens revoked')
    record({ kind: 'revoke', to: 'appleid.apple.com', body: 'Sign in with Apple tokens revoked' })
    return { ok: true }
  },
}
