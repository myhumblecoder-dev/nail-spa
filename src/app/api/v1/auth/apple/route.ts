import { nativeSignIn } from '@/lib/nativeSignIn'

/**
 * Native Sign in with Apple: `{identityToken, fullName?}` → `{token, expires, me}`.
 * Signed-out by nature, so exempt from the guard walk (memberRoutes.test.ts);
 * rate limited per IP instead. Audience: `AUTH_APPLE_BUNDLE_ID`.
 */
export async function POST(request: Request) {
  return nativeSignIn(request, 'apple')
}
