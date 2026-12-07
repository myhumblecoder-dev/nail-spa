import XCTest

/// A brand-new person whose first sign-in is the app's own, through the
/// shipping Sign in with Apple code (Debug-only `-DevAppleIdentityToken`),
/// so the test controls the name Apple hands over, or that there is none
/// (ADR 0110, ux-design §4.2a). `UITestNewcomer` signs up through the API
/// with a name first; this one leaves the first sign-in to the app.
///
/// Signed with the repo's dev test key (`UITestIdentityToken`), which the
/// local server accepts only through `AUTH_JWKS_OVERRIDE` (ADR 0080).
struct UITestAppleNewcomer {
    let sub: String

    /// `AUTH_APPLE_BUNDLE_ID` in `.env.example`: the app's bundle id.
    private static let appleAudience = "dev.myhumblecoder.nailspa"

    static func make() throws -> UITestAppleNewcomer {
        UITestAppleNewcomer(sub: "uitest-\(UUID().uuidString.lowercased())")
    }

    func appleIdentityToken() throws -> String {
        try UITestIdentityToken.apple(sub: sub, audience: Self.appleAudience)
    }

    /// Deletes the account (ADR 0040), so test people don't pile up in
    /// Yoyo's client list. Signs in again through the API for a session of
    /// its own; a person the app never signed in is created and deleted.
    func delete() {
        guard let token = try? appleIdentityToken(),
              let reply = try? UITestAPI.anonymous("POST", "/api/v1/auth/apple", body: ["identityToken": token]),
              let session = reply.json["token"] as? String else { return }
        _ = try? UITestAPI(token: session).call("DELETE", "/api/v1/me", body: ["confirm": "DELETE"])
    }
}

extension UITestApp {
    /// Starts the app signed out and signs `person` in as Apple's sheet
    /// would, with `appleFullName` as the first-authorisation name (nil:
    /// Apple gave none).
    static func launch(as person: UITestAppleNewcomer, appleFullName: String?) throws -> XCUIApplication {
        let app = XCUIApplication()
        // No -UITestResetSession: the app stops there, signed out. The Apple
        // sign-in replaces whatever session the Keychain held.
        var arguments = [
            "-APIBaseURL", baseURL,
            "-DevAppleIdentityToken", try person.appleIdentityToken(),
        ]
        if let appleFullName { arguments += ["-DevAppleFullName", appleFullName] }
        app.launchArguments = arguments + allowNotifications
        app.launch()
        return app
    }
}
