import { nativeSignIn } from '@/lib/nativeSignIn'

/**
 * Native Google sign-in: `{idToken, fullName?}` → `{token, expires, me}`.
 * Signed-out by nature, so exempt from the guard walk (memberRoutes.test.ts);
 * rate limited per IP instead. Audience: `AUTH_GOOGLE_IOS_CLIENT_ID`.
 */
export async function POST(request: Request) {
  return nativeSignIn(request, 'google')
}
