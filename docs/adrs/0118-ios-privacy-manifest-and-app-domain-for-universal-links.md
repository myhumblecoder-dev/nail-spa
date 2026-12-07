# 0118. iOS: the privacy manifest declares what the server keeps, and APP_DOMAIN drives both the applinks entitlement and the Router's link hosts

- Status: Accepted
- Date: 2026-12-06
- Deciders: orchestrator, ios-engineer
- Amends: [0082](0082-router-held-routes-and-push-tap-ui-test.md) (https links count on APP_DOMAIN as well as the API host)
- Related: [0082](0082-router-held-routes-and-push-tap-ui-test.md), [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md), [0111](0111-deterministic-only-no-ai.md), [0091](0091-website-is-a-landing-page-ios-only-client.md), [0058](0058-dev-tools-guarded-dev-only.md), [architecture §10.1](../architecture.md#101-project), [§10.4](../architecture.md#104-links), [§10.5](../architecture.md#105-account-deletion-privacy), issues #53 and #54

## Context

App Store Connect requires a privacy manifest (`PrivacyInfo.xcprivacy`) that
names every data type the app collects and every required-reason API it
calls, and it must agree with the App Privacy answers and `/privacy`. Issue
#53 was written before ADR 0110 and 0111 and lists a phone number and an AI
provider; neither exists any more. Separately, invite links are universal
links on `https://yocandynails.beauty/i/*` (#54), so the app must claim the
domain with `com.apple.developer.associated-domains`. Until now the Router
took `https` links only on the API base URL's host, and Release's API base
URL is still the `nailspa.invalid` placeholder, so a claimed link would have
been handed to the app and then refused as "not ours".

## Decision

**Privacy manifest.** We declare what the app sends to our server and the
server keeps, all Linked, none Tracking, App Functionality only: Name, Email
Address, Physical Address (the studio address the owner enters), User ID
(Apple `sub`, our user id), Device ID (the APNs token), Purchase History
(bookings: service, price, day, and the owner's paid mark; the money moves
outside the app), Other User Content (messages, join requests, vouch answers,
invite labels, the owner's notes, terms and settings) and Customer Support
(message reports). Tracking is false with no tracking domains. The one
required-reason API is `UserDefaults` with `CA92.1` (the last APNs token, for
sign-out). We list nothing we do not collect: no phone number, location,
contacts, photos, health, payment info or diagnostics. A unit test reads the
manifest from the built app and pins this set; `check-release-build.sh`
fails a Release build without it.

**Universal links.** We add an `APP_DOMAIN` build setting per configuration
in `ios/project.yml`. It feeds the entitlement
(`applinks:$(APP_DOMAIN)`) and the Info.plist key `NailSpaAppDomain`, which
`AppConfig.linkHosts` adds to the API host as the Router's `webHosts`. Both
Debug and Release set `yocandynails.beauty`, so one entitlements file serves
both, as `aps-environment`'s does. The Router's parsing is unchanged: `/i/<code>`
on the domain is an invite, `/m/<id>` is unknown, exactly as through
`nailspa://`. Only the apex host is claimed; `www.` is not ours.

## Consequences

- Positive: links work in a Release build whatever host the API ends up on,
  and changing the link domain is one build setting. A manifest missing from
  the bundle, or a type silently added or dropped, fails a test.
- Negative: a signed build of either configuration needs Associated Domains
  enabled on the App ID (an owner action in the Developer portal) before the
  first TestFlight build; Xcode's automatic signing on a device may otherwise
  try to add it. A Debug build on a physical phone also claims the real
  domain and so opens real invite links against `localhost`.
- Follow-ups: the App Privacy answers in `ios/STORE-LISTING.md` and `/privacy`
  must list the same eight types (S13.1). Universal links are verified on the
  first TestFlight build (S13.4). The Release `API_BASE_URL` placeholder is
  replaced when the production API host is set. Revisit the manifest whenever
  a request body gains a new kind of data.

## Alternatives considered

- **Leave Debug without the entitlement** (a second Debug entitlements file
  via `CODE_SIGN_ENTITLEMENTS`): two files to keep in step for Sign in with
  Apple and APNs, for no gain in the Simulator, where Debug links are
  `nailspa://` and CI signs nothing.
- **Keep the Router on the API host only and set Release's `API_BASE_URL` to
  the domain**: ties links to where the API is served and changes the
  production API host, which is outside this change.
- **Declare Purchase History as not collected**: bookings carry a price and a
  paid mark linked to the client; under-declaring is what gets an app
  rejected, so we declare it.
