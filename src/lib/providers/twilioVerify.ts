import { refusalError, twilioConfig, twilioPost } from './twilio'
import type { VerifyProvider } from './types'

// Phone codes through Twilio Verify (ADR 0049). Twilio makes, texts and
// expires the code; we never see or store it. Error codes:
// https://www.twilio.com/docs/api/errors

/** Numbers Twilio won't send a code to: invalid, not a mobile, a landline. */
const BAD_NUMBER = new Set([21211, 21614, 60200, 60205])
/** Max send attempts for this number. */
const MAX_SENDS = 60203
/** No live verification for the number: expired, already approved, or cancelled. */
const NOT_FOUND = 20404
/** Max check attempts: this code has had too many guesses. */
const MAX_CHECKS = 60202

const serviceUrl = (sid: string, path: string) => `https://verify.twilio.com/v2/Services/${sid}/${path}`

export const twilioVerify: VerifyProvider = {
  // The route answers every number the same (ADR 0037), so a refusal is
  // returned for it to log, never thrown.
  async startVerification(phone) {
    const config = twilioConfig()
    const res = await twilioPost(
      serviceUrl(config.TWILIO_VERIFY_SERVICE_SID, 'Verifications'),
      { To: phone, Channel: 'sms' },
      config
    )
    if (res.ok) return { ok: true }
    if (res.code !== null && BAD_NUMBER.has(res.code)) return { ok: false, error: 'bad_number' }
    if (res.code === MAX_SENDS) return { ok: false, error: 'too_many_codes' }
    return { ok: false, error: refusalError(res) }
  },

  async checkVerification(phone, code) {
    const config = twilioConfig()
    const res = await twilioPost(
      serviceUrl(config.TWILIO_VERIFY_SERVICE_SID, 'VerificationCheck'),
      { To: phone, Code: code },
      config
    )
    if (res.ok) return { approved: res.body.status === 'approved' }
    if (res.code === NOT_FOUND) return { approved: false, expired: true }
    if (res.code === MAX_CHECKS) return { approved: false, tooManyAttempts: true }
    return { approved: false, error: refusalError(res) }
  },
}
