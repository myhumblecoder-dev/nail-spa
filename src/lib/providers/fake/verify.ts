import { record } from '@/lib/outbox'
import type { VerifyProvider } from '../types'

/** The one code the fake accepts (architecture §14.5). */
export const FAKE_CODE = '000000'

// No per-phone state: 000000 is approved even without a start, so personas,
// scripts and UI tests can sign in without first reading the outbox.
export const fakeVerify: VerifyProvider = {
  async startVerification(phone) {
    const body = `Nail Spa code: ${FAKE_CODE}`
    console.info(`[fake verify] ${phone}: ${body}`)
    record({ kind: 'verify', to: phone, body })
    return { ok: true }
  },

  async checkVerification(_phone, code) {
    return { approved: code === FAKE_CODE }
  },
}
