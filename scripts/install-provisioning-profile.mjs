#!/usr/bin/env node
// Fetches the App Store provisioning profile for BUNDLE_ID from App Store
// Connect, creating it if there is none, and installs it where xcodebuild
// looks. Run by .github/workflows/ios-cd.yml; ported from Roughly.
//
// xcodebuild's cloud signing (-allowProvisioningUpdates with automatic
// signing) needs an API key with the Admin role. An App Manager key can create
// and read profiles through the API but cannot drive cloud signing, and the
// failure is an unhelpful pair:
//
//   error: exportArchive Cloud signing permission error
//   error: exportArchive No profiles for '<bundle id>' were found
//
// the second of which is untrue when a matching ACTIVE profile exists.
// Fetching the profile ourselves sidesteps cloud signing entirely and keeps the
// key at the least privilege that works.
//
// Writes the profile name to GITHUB_OUTPUT as profile_name, for the archive
// and ExportOptions.plist to reference.
//
//   BUNDLE_ID=dev.myhumblecoder.nailspa APP_STORE_CONNECT_KEY_ID=… \
//   APP_STORE_CONNECT_ISSUER_ID=… node scripts/install-provisioning-profile.mjs
import { createSign } from 'node:crypto'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import {
  expandHome,
  findAppStoreProfile,
  missingEntitlements,
  profileUuid,
} from './lib/provisioning-profile.mjs'

const KEY_ID = process.env.APP_STORE_CONNECT_KEY_ID
const ISSUER_ID = process.env.APP_STORE_CONNECT_ISSUER_ID
// From the workflow, which names it once for this and for ExportOptions.plist.
// Roughly read it from appstore-kit's appstore.config.json, which this repo
// does not have.
const BUNDLE_ID = process.env.BUNDLE_ID
const KEYS_DIR = expandHome(
  process.env.APP_STORE_CONNECT_KEYS_DIR ?? join(homedir(), '.appstoreconnect/private_keys'),
  homedir(),
)

if (!KEY_ID || !ISSUER_ID || !BUNDLE_ID) {
  console.error('BUNDLE_ID, APP_STORE_CONNECT_KEY_ID and APP_STORE_CONNECT_ISSUER_ID are required')
  process.exit(2)
}

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
const now = Math.floor(Date.now() / 1000)
const header = b64({ alg: 'ES256', kid: KEY_ID, typ: 'JWT' })
const payload = b64({ iss: ISSUER_ID, iat: now, exp: now + 900, aud: 'appstoreconnect-v1' })
const signer = createSign('SHA256')
signer.update(`${header}.${payload}`)
// ieee-p1363: OpenSSL's DER default is a silent 401.
const key = readFileSync(join(KEYS_DIR, `AuthKey_${KEY_ID}.p8`), 'utf8')
const TOKEN = `${header}.${payload}.${signer.sign({ key, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`

async function api(method, path, body) {
  const res = await fetch(`https://api.appstoreconnect.apple.com${path}`, {
    method,
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  if (!res.ok) {
    console.error(`${method} ${path} → HTTP ${res.status}`)
    console.error(text.slice(0, 400))
    process.exit(1)
  }
  return text ? JSON.parse(text) : null
}

// An ACTIVE App Store profile for this bundle id, created if there is none.
// Enabling a capability on the App ID invalidates its existing profiles, so
// after the owner turns one on, the next run lands here and makes a new one.
let profile = findAppStoreProfile(await api('GET', '/v1/profiles?limit=200&include=bundleId'), BUNDLE_ID)

if (!profile) {
  const ids = await api('GET', '/v1/bundleIds?limit=200')
  const target = (ids.data ?? []).find((b) => b.attributes.identifier === BUNDLE_ID)
  if (!target) {
    console.error(`No App ID registered for ${BUNDLE_ID} (an owner step: ios/RELEASING.md)`)
    process.exit(1)
  }
  const certs = await api('GET', '/v1/certificates?limit=200')
  const dist = (certs.data ?? []).filter((c) => c.attributes.certificateType === 'DISTRIBUTION')
  if (dist.length === 0) {
    console.error('No DISTRIBUTION certificate in the account')
    process.exit(1)
  }
  const created = await api('POST', '/v1/profiles', {
    data: {
      type: 'profiles',
      attributes: { name: `${BUNDLE_ID} App Store`, profileType: 'IOS_APP_STORE' },
      relationships: {
        bundleId: { data: { type: 'bundleIds', id: target.id } },
        certificates: { data: dist.map((c) => ({ type: 'certificates', id: c.id })) },
      },
    },
  })
  profile = created.data
  console.log(`created profile "${profile.attributes.name}"`)
}

const decoded = Buffer.from(profile.attributes.profileContent, 'base64')
// latin1: the profile is CMS-signed binary around an XML plist, and latin1
// maps every byte to one character, so the plist part reads as written.
const text = decoded.toString('latin1')
const uuid = profileUuid(text)
if (!uuid) {
  console.error('Could not read a UUID out of the profile')
  process.exit(1)
}

// Reported, not assumed: an export fails confusingly if the profile lacks an
// entitlement the app declares.
const missing = missingEntitlements(text)
if (missing.length > 0) {
  console.error(`profile "${profile.attributes.name}" does not grant: ${missing.join(', ')}`)
  console.error('Enable the matching capability on the App ID (an owner step: ios/RELEASING.md).')
  process.exit(1)
}

const dir = join(homedir(), 'Library/MobileDevice/Provisioning Profiles')
mkdirSync(dir, { recursive: true })
writeFileSync(join(dir, `${uuid}.mobileprovision`), decoded)

console.log(`installed "${profile.attributes.name}"  ${uuid}`)
console.log(`expires ${profile.attributes.expirationDate}`)
if (process.env.GITHUB_OUTPUT) {
  writeFileSync(process.env.GITHUB_OUTPUT, `profile_name=${profile.attributes.name}\n`, { flag: 'a' })
}
