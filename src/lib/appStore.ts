/**
 * The App Store link for the website's download badge, from `APP_STORE_URL`,
 * or null until the app is listed (the badge then reads "Coming soon to the
 * App Store"). Only an https link on apps.apple.com counts: a typo or a
 * stray value in the environment must never send visitors somewhere else.
 */
export function appStoreLink(raw: string | undefined): string | null {
  const value = raw?.trim()
  if (!value) return null
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' || url.hostname !== 'apps.apple.com') return null
  if (url.username || url.password) return null
  return value
}
