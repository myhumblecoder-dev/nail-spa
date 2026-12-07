// The seams every external service sits behind (ADR 0056). Business code
// depends on these interfaces and gets an implementation from getProviders();
// it never imports APNs or Resend itself. There are no texts or phone codes
// (ADR 0110) and no model provider (ADR 0111).

/** The fields of a `DeviceToken` row a push needs. */
export type PushDevice = { token: string; apnsEnv: string }

/** Every push carries a `route` so a tap opens the right screen (ADR 0051). */
export type PushMessage = {
  title: string
  body: string
  route: string
  threadId?: string
  collapseId?: string
}

/** `unregistered`: APNs said 410, so the caller drops that device token. */
export type SendPushResult = { ok: boolean; unregistered: boolean; error?: string }

export interface PushProvider {
  sendPush(device: PushDevice, message: PushMessage): Promise<SendPushResult>
}

/**
 * `error` is a short code safe to store (Apple's error name or an HTTP
 * status), never the authorization code or a token.
 */
export type AppleRevokeResult = { ok: boolean; error?: string }

/**
 * Sign in with Apple token revocation on account deletion (ADR 0041): the
 * app's fresh `authorizationCode` is exchanged and its token revoked, but only
 * if the exchanged `id_token`'s `sub` is `expectedSub`, the Apple sub on the
 * account being deleted (#175). A code from another Apple ID (the phone has
 * switched since sign-up) is `sub_mismatch` and that grant is left alone; an
 * answer with no `id_token`, or one that can't be read, is `id_token_missing`
 * / `id_token_invalid`, also not revoked. Never throws: a failure is the
 * caller's to record, and never blocks deletion.
 */
export interface AppleRevokeProvider {
  revoke(authorizationCode: string, now: Date, expectedSub: string): Promise<AppleRevokeResult>
}

/**
 * One plain-text email (ADR 0114). Only the developer is ever emailed: a
 * client's report of a message. `idempotencyKey` is the Notice key, passed on
 * so the service itself drops a repeat of the same send.
 */
export type EmailMessage = { to: string; subject: string; text: string; idempotencyKey?: string }

/** `error` is a short code safe to store (the service's error name or the HTTP status), never the key or the text. */
export type SendEmailResult = { ok: boolean; error?: string }

/** Never throws: a failure is the caller's to record in the Notice ledger. */
export interface EmailProvider {
  send(message: EmailMessage): Promise<SendEmailResult>
}

export type Providers = {
  push: PushProvider
  appleRevoke: AppleRevokeProvider
  email: EmailProvider
}
