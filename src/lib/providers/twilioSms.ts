import { refusalError, twilioConfig, twilioPost } from './twilio'
import type { SmsProvider } from './types'

// Texts through the Twilio Messaging Service (ADR 0049): the service picks the
// A2P-registered sender and applies Advanced Opt-Out, so we never send from a
// bare number. Error codes: https://www.twilio.com/docs/api/errors

/** The number replied STOP: Twilio refuses every text to it until START. */
const OPTED_OUT = 21610
/** Not a valid number, or not one that can receive texts. */
const BAD_NUMBER = new Set([21211, 21614])

export const twilioSms: SmsProvider = {
  // `key` is not sent: Twilio's Messages API has no idempotency key. The
  // Notice claim in notify.ts is what keeps a text from going twice (ADR 0055).
  async sendText(phone, body) {
    const config = twilioConfig()
    const res = await twilioPost(
      `https://api.twilio.com/2010-04-01/Accounts/${config.TWILIO_ACCOUNT_SID}/Messages.json`,
      { To: phone, MessagingServiceSid: config.TWILIO_MESSAGING_SERVICE_SID, Body: body },
      config
    )
    if (res.ok) return { ok: true }
    if (res.code === OPTED_OUT) return { ok: false, optedOut: true, error: 'opted_out' }
    if (res.code !== null && BAD_NUMBER.has(res.code)) return { ok: false, error: 'bad_number' }
    return { ok: false, error: refusalError(res) }
  },
}
