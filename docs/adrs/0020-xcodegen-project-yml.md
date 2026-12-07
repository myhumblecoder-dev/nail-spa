# 0020. XcodeGen `project.yml` is the iOS project's source of truth

- Status: Accepted; the `GoogleSignIn-iOS` package removed by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md)
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [architecture §10.1](../architecture.md#101-project), [architecture §14.2](../architecture.md#142-ios-base-url-and-ats-by-build-configuration)

## Context

`.xcodeproj` files are unreadable in diffs and conflict whenever two agents add
files. Roughly uses XcodeGen.

## Decision

- `ios/project.yml` is the source of truth; `ios/*.xcodeproj` is generated
  (`cd ios && xcodegen generate`) and gitignored. Never change settings in
  Xcode's UI.
- Targets `NailSpa`, `NailSpaTests`, `NailSpaUITests`; iOS 17+; **iPhone only**
  (`TARGETED_DEVICE_FAMILY: "1"`, avoiding mandatory iPad screenshots).
- Per-configuration build settings: `API_BASE_URL` and `APS_ENVIRONMENT`
  differ for Debug and Release.
- One package: `GoogleSignIn-iOS`.

## Consequences

- Positive: reviewable project changes; no merge conflicts in pbxproj.
- Negative: everyone needs `xcodegen` installed; Xcode-UI edits are silently lost.

## Alternatives considered

- **Checked-in `.xcodeproj`:** conflicts and unreviewable diffs.
- **Tuist / SwiftPM-only app:** more tooling than needed; XcodeGen is proven in Roughly.
