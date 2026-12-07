import type { PushMessage } from './types'

/**
 * The APNs JSON body for a push (architecture §9). Shared by the fake, which
 * hands it to the Simulator, and the real APNs sender (src/lib/push.ts), so the
 * Simulator sees exactly what a phone would.
 *
 * `collapseId` is not here: APNs takes it as the `apns-collapse-id` header.
 */
export function apnsPayload(message: PushMessage) {
  return {
    aps: {
      alert: { title: message.title, body: message.body },
      sound: 'default',
      ...(message.threadId ? { 'thread-id': message.threadId } : {}),
    },
    route: message.route,
  }
}
