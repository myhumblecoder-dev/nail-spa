# Releasing the iOS app

CI (`.github/workflows/ios.yml`) tests every change under `ios/` and checks an
unsigned Release simulator build with `ios/scripts/check-release-build.sh`.

CD (`.github/workflows/ios-cd.yml`) archives a Release build, signs it for the
App Store and uploads it to TestFlight. It is **manual** (`workflow_dispatch`)
and **runs only with the owner's OK, every time** (AGENTS.md › Ask first): a
build number can never be reused. Agents never start it.

## Versions

- `MARKETING_VERSION` (`ios/project.yml`) must equal the version created in App
  Store Connect: builds are matched to a version by
  `CFBundleShortVersionString`. A released version's train is closed, so the
  next upload after a release needs a bump. Only a release issue bumps it.
- `CURRENT_PROJECT_VERSION` is `github.run_number`, passed by CD. App Store
  Connect rejects a build number it has already seen; `project.yml`'s `"1"` is
  the local default only.

## Before the first run (owner steps)

These touch the Apple Developer account and App Store Connect, so each is the
owner's to do (AGENTS.md › Ask first). The team is `S84D3BXRYL`, shared with
Roughly.

1. **App ID** `dev.myhumblecoder.nailspa` with **Sign in with Apple**, **Push
   Notifications** and **Associated Domains** enabled. These are the three
   entitlements in `ios/NailSpa/NailSpa.entitlements`; the profile step fails,
   naming the missing one, if any is off. Enabling a capability later
   invalidates the existing profile, and the next run makes a new one.
2. **App Store Connect app record** for that bundle ID. TestFlight needs it.
3. **External TestFlight group** with Yoyo as its only tester, and no public
   link (ADR 0022).
4. **Production server ready**: `yocandynails.beauty` serves the API and the
   apple-app-site-association file; `APNS_*` and `AUTH_APPLE_BUNDLE_ID` are
   set for this bundle ID; `OWNER_EMAIL` (or `OWNER_APPLE_SUB`) names Yoyo's
   Apple ID, so her first sign-in makes her the owner (architecture §2.4).

## Secrets

`Settings → Secrets and variables → Actions`. The same names Roughly uses, and
the same distribution certificate and API key can serve both apps, since they
belong to the team, not the app.

| Secret | Value |
|---|---|
| `IOS_DIST_CERT_P12_BASE64` | `base64 -i Distribution.p12` (an Apple Distribution certificate, exported from Keychain Access with a password) |
| `IOS_DIST_CERT_PASSWORD` | the password it was exported with |
| `APP_STORE_CONNECT_KEY_ID` | the API key's 10-character id |
| `APP_STORE_CONNECT_ISSUER_ID` | the UUID shown above the key list |
| `APP_STORE_CONNECT_PRIVATE_KEY` | `base64 -i AuthKey_<id>.p8` |

The API key needs the **App Manager** role, no more: CD fetches the
provisioning profile itself (`scripts/install-provisioning-profile.mjs`)
instead of using Xcode's cloud signing, which would need Admin. CD stops at
once with a list if any secret is missing.

## Running it

With the owner's OK: Actions → **iOS CD** → Run workflow, on the branch whose
app should ship (normally `main`, after its release PR). The build talks to
production, so the server it needs must already be live there.

What it does, in order:

1. Checks the secrets, generates the project with XcodeGen, and re-runs the
   source checks: dev paths only in `NailSpa/Dev/` (ADR 0058), and the tests
   of both check scripts.
2. Imports the distribution certificate into a throwaway keychain, installs the
   API key, and fetches (or creates) the active App Store profile for
   `dev.myhumblecoder.nailspa`, refusing one that lacks an entitlement the
   app declares.
3. Archives Release with manual signing and build number = run number.
4. Runs `check-release-build.sh --signed` on the archived app, and again on
   the app inside the exported `.ipa`, before uploading. A build fails there
   if it has:
   - Debug-only keys (the localhost ATS exception, the `nailspa` scheme), a
     `/api/dev/` string or the persona picker;
   - no app icon or no `PrivacyInfo.xcprivacy`;
   - an API base URL that is not an `https` origin on a real host, or an app
     domain that is not one (reserved names such as `.invalid`, `.test`,
     `example.com`, `.local` and IP literals are refused);
   - a signature without `aps-environment` = `production`, without
     `applinks:<app domain>`, or with `get-task-allow`.
5. Exports the `.ipa` and uploads it with `altool`.
6. Keeps the `.xcarchive` as an artifact for 7 days, pass or fail: a signing
   problem is easier to diagnose from the archive than from the log.

The build then takes a few minutes to process in App Store Connect before it
can go to the TestFlight group.

## Not ported from Roughly

- **appstore-kit's `check --static`.** It lives in a separate repository not
  set up for this app; `check-release-build.sh` covers what a store build must
  carry.
- **The App Store Connect listing and submission scripts.** Submission is the
  owner's step; `ios/SUBMITTING.md` will describe it (#56).
