// @vitest-environment node
/**
 * The decisions install-provisioning-profile.mjs makes about App Store
 * Connect's answers, without App Store Connect: which profile to use, what is
 * in it, and where the API key is.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  REQUIRED_ENTITLEMENTS,
  expandHome,
  findAppStoreProfile,
  missingEntitlements,
  profileUuid,
} from './provisioning-profile.mjs'

const BUNDLE = 'dev.myhumblecoder.nailspa'

// The shape of GET /v1/profiles?include=bundleId, trimmed to what is read.
function profile(id: string, attrs: { type?: string; state?: string }, bundleRef: string) {
  return {
    id,
    attributes: {
      name: `profile ${id}`,
      profileType: attrs.type ?? 'IOS_APP_STORE',
      profileState: attrs.state ?? 'ACTIVE',
    },
    relationships: { bundleId: { data: { type: 'bundleIds', id: bundleRef } } },
  }
}
const included = [
  { id: 'B1', type: 'bundleIds', attributes: { identifier: BUNDLE } },
  // The same team holds Roughly's App ID.
  { id: 'B2', type: 'bundleIds', attributes: { identifier: 'dev.myhumblecoder.nutritioncoach' } },
  // A prefix of ours, which must not count as ours.
  { id: 'B3', type: 'bundleIds', attributes: { identifier: `${BUNDLE}.tests` } },
]

describe('findAppStoreProfile', () => {
  it('picks the active App Store profile for this bundle id', () => {
    const response = {
      data: [profile('P2', {}, 'B2'), profile('P1', {}, 'B1')],
      included,
    }
    expect(findAppStoreProfile(response, BUNDLE)?.id).toBe('P1')
  })

  it('ignores another app, a development profile, an invalid one and a bundle id that only starts like ours', () => {
    const response = {
      data: [
        profile('roughly', {}, 'B2'),
        profile('dev', { type: 'IOS_APP_DEVELOPMENT' }, 'B1'),
        profile('stale', { state: 'INVALID' }, 'B1'),
        profile('tests', {}, 'B3'),
      ],
      included,
    }
    expect(findAppStoreProfile(response, BUNDLE)).toBeUndefined()
  })

  it('copes with an account that has no profiles at all', () => {
    expect(findAppStoreProfile({}, BUNDLE)).toBeUndefined()
    expect(findAppStoreProfile({ data: [] }, BUNDLE)).toBeUndefined()
  })
})

// A decoded .mobileprovision is CMS-signed binary around an XML plist; only
// the plist part matters here.
function provision(entitlementKeys: string[], uuid = '1A2B3C4D-0000-1111-2222-333344445555') {
  const ents = entitlementKeys.map((k) => `\t\t<key>${k}</key>\n\t\t<string>x</string>`).join('\n')
  return `0\x82\x0b\x01garbage<?xml version="1.0"?>
<plist version="1.0"><dict>
\t<key>Entitlements</key>
\t<dict>
${ents}
\t</dict>
\t<key>Name</key><string>dev.myhumblecoder.nailspa App Store</string>
\t<key>UUID</key>
\t<string>${uuid}</string>
</dict></plist>\x00\x01more garbage`
}

describe('profileUuid', () => {
  it('reads the UUID the profile is installed under', () => {
    expect(profileUuid(provision([]))).toBe('1A2B3C4D-0000-1111-2222-333344445555')
  })

  it('returns null when there is none', () => {
    expect(profileUuid('not a profile')).toBeNull()
  })
})

describe('missingEntitlements', () => {
  it('requires what NailSpa.entitlements declares, and not Roughly\'s App Attest', () => {
    expect([...REQUIRED_ENTITLEMENTS].sort()).toEqual([
      'aps-environment',
      'com.apple.developer.applesignin',
      'com.apple.developer.associated-domains',
    ])
  })

  it('is every entitlement the app declares, so a capability added later is checked too', () => {
    // XcodeGen writes this file from project.yml, and it is checked in.
    const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
    const declared = readFileSync(join(root, 'ios/NailSpa/NailSpa.entitlements'), 'utf8')
    const keys = [...declared.matchAll(/<key>([^<]+)<\/key>/g)].map((m) => m[1])
    expect([...REQUIRED_ENTITLEMENTS].sort()).toEqual(keys.sort())
  })

  it('is empty when the profile grants every one', () => {
    expect(missingEntitlements(provision([...REQUIRED_ENTITLEMENTS]))).toEqual([])
  })

  it('names each one the App ID has not enabled', () => {
    expect(missingEntitlements(provision(['aps-environment']))).toEqual([
      'com.apple.developer.applesignin',
      'com.apple.developer.associated-domains',
    ])
  })

  it('counts an entitlement only as a key, not as text elsewhere in the profile', () => {
    const text = provision(['aps-environment', 'com.apple.developer.applesignin']).replace(
      '<key>Name</key><string>',
      '<key>Name</key><string>com.apple.developer.associated-domains ',
    )
    expect(missingEntitlements(text)).toEqual(['com.apple.developer.associated-domains'])
  })
})

describe('expandHome', () => {
  it('expands a leading ~, which arrives literally from a YAML env value', () => {
    expect(expandHome('~/.appstoreconnect/private_keys', '/Users/runner')).toBe(
      '/Users/runner/.appstoreconnect/private_keys',
    )
    expect(expandHome('~', '/Users/runner')).toBe('/Users/runner')
  })

  it('leaves other paths alone, including a ~ that is not a home directory', () => {
    expect(expandHome('/keys', '/Users/runner')).toBe('/keys')
    expect(expandHome('~other/keys', '/Users/runner')).toBe('~other/keys')
    expect(expandHome('/a/~/b', '/Users/runner')).toBe('/a/~/b')
  })
})
