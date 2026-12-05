// The seams every external service sits behind (ADR 0056). Business code
// depends on these interfaces and gets an implementation from getProviders();
// it never imports APNs itself. There are no texts or phone codes (ADR 0110)
// and no model provider (ADR 0111).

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
 * app's fresh `authorizationCode` is exchanged and its token revoked. Never
 * throws: a failure is the caller's to record, and never blocks deletion.
 */
export interface AppleRevokeProvider {
  revoke(authorizationCode: string, now: Date): Promise<AppleRevokeResult>
}

export type Providers = {
  push: PushProvider
  appleRevoke: AppleRevokeProvider
}
