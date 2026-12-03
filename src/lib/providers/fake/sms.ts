import { record } from '@/lib/outbox'
import type { SmsProvider } from '../types'

/**
 * Twilio's magic number for a recipient that has opted out (21610). Texting
 * it locally runs the STOP path end to end (ADR 0104): notify records
 * `smsOptedOutAt` and settles the notice as `opted_out`.
 */
export const FAKE_OPTED_OUT_PHONE = '+15005550004'

export const fakeSms: SmsProvider = {
  async sendText(phone, body, key) {
    if (phone === FAKE_OPTED_OUT_PHONE) {
      console.info(`[fake sms] ${phone} (${key}): refused, opted out (21610)`)
      return { ok: false, optedOut: true, error: 'opted_out' }
    }
    console.info(`[fake sms] ${phone} (${key}): ${body}`)
    record({ kind: 'sms', to: phone, body, key })
    return { ok: true }
  },
}
