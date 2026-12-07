// What install-provisioning-profile.mjs decides about App Store Connect's
// answers, kept apart from the network so it can be tested without it.

// Every entitlement ios/NailSpa/NailSpa.entitlements declares. A profile
// without one makes the export fail with a message that names the profile,
// not the capability the App ID is missing, so the install step checks first.
// Keep in step with project.yml's `entitlements.properties`.
export const REQUIRED_ENTITLEMENTS = Object.freeze([
  'aps-environment',
  'com.apple.developer.applesignin',
  'com.apple.developer.associated-domains',
])

/**
 * The ACTIVE App Store profile for exactly this bundle id, from a
 * `GET /v1/profiles?include=bundleId` response. The team also holds other
 * apps' profiles (Roughly's), and development and expired ones.
 */
export function findAppStoreProfile(response, bundleId) {
  const bundles = response.included ?? []
  return (response.data ?? []).find((p) => {
    if (p.attributes.profileType !== 'IOS_APP_STORE') return false
    if (p.attributes.profileState !== 'ACTIVE') return false
    const ref = p.relationships?.bundleId?.data?.id
    return bundles.some((b) => b.id === ref && b.attributes.identifier === bundleId)
  })
}

/** The UUID a decoded .mobileprovision is installed under, or null. */
export function profileUuid(profileText) {
  return profileText.match(/<key>UUID<\/key>\s*<string>([^<]+)<\/string>/)?.[1] ?? null
}

/**
 * The required entitlements the profile does not grant. Matched as plist
 * keys, so the same words in the profile's name or elsewhere do not count.
 */
export function missingEntitlements(profileText, required = REQUIRED_ENTITLEMENTS) {
  return required.filter((name) => !profileText.includes(`<key>${name}</key>`))
}

// A "~" arriving from a YAML env value is a literal tilde, since nothing
// expands it before node sees it.
export function expandHome(path, home) {
  return path.replace(/^~(?=\/|$)/, home)
}
