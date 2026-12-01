import { record } from '@/lib/outbox'
import type { SmsProvider } from '../types'

export const fakeSms: SmsProvider = {
  async sendText(phone, body, key) {
    console.info(`[fake sms] ${phone} (${key}): ${body}`)
    record({ kind: 'sms', to: phone, body, key })
    return { ok: true }
  },
}
