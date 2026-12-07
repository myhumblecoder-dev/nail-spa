// Persona sign-in for the Simulator and the UI tests (architecture §14.3,
// §14.8). In NailSpa/Dev/, which Release does not compile, and inside
// `#if DEBUG` as the second guard (ADR 0058).
#if DEBUG
import Foundation
import OSLog

/// A seeded persona, from `GET /api/dev/personas`.
struct DevPersona: Decodable, Identifiable, Equatable {
    let id: String
    let name: String?
    let stage: Stage
}

private struct DevToken: Decodable {
    let token: String
}

private struct DevSignInBody: Encodable {
    let persona: String
}

enum DevLaunch {
    /// `-UITestPersona <id>`: sign in as that persona at launch.
    static func persona(in arguments: [String]) -> String? {
        guard let flag = arguments.firstIndex(of: "-UITestPersona"),
              arguments.indices.contains(flag + 1),
              !arguments[flag + 1].isEmpty else { return nil }
        return arguments[flag + 1]
    }

    /// `-UITestResetSession`: start signed out. Every UI test that does not
    /// pass `-UITestPersona` passes this, so it cannot inherit the previous
    /// test's session from the Keychain and pass or fail by test order.
    static func resetSession(in arguments: [String]) -> Bool {
        arguments.contains("-UITestResetSession")
    }

    /// `-DevAppleIdentityToken <jwt> [-DevAppleFullName "Given Family"]`:
    /// what the Apple sheet would hand back, for a token signed by
    /// src/lib/identity.testkit.ts (ADR 0080). Everything after the sheet
    /// (the request, the server's answer, the stage screen) is then the
    /// shipping code, run against the local server without an Apple ID.
    static func appleCredential(in arguments: [String]) -> AppleCredential? {
        guard let token = value(after: "-DevAppleIdentityToken", in: arguments) else { return nil }
        var fullName: PersonNameComponents?
        if let name = value(after: "-DevAppleFullName", in: arguments) {
            let parts = name.split(separator: " ", maxSplits: 1).map(String.init)
            var components = PersonNameComponents()
            components.givenName = parts.first
            components.familyName = parts.count > 1 ? parts[1] : nil
            fullName = components
        }
        return AppleCredential(
            identityToken: Data(token.utf8),
            // A stand-in: a real code exists only after Apple's sheet.
            authorizationCode: Data("dev-authorization-code".utf8),
            fullName: fullName
        )
    }

    /// Deleting asks Apple's sheet for a fresh code (ADR 0041). A launch with
    /// `-DevAppleIdentityToken` already stands in for the sheet at sign-in,
    /// so it stands in here too, with the same stand-in code; the local
    /// server's fake revoke accepts it and writes a `revoke` outbox entry.
    @MainActor
    static func appleReauthorizer(in arguments: [String]) -> AppleReauthorizing? {
        guard value(after: "-DevAppleIdentityToken", in: arguments) != nil else { return nil }
        return DevAppleReauthorization()
    }

    private static func value(after flag: String, in arguments: [String]) -> String? {
        guard let index = arguments.firstIndex(of: flag),
              arguments.indices.contains(index + 1),
              !arguments[index + 1].isEmpty else { return nil }
        return arguments[index + 1]
    }
}

/// What Apple's reauthorization sheet would hand back, without the sheet.
@MainActor
private struct DevAppleReauthorization: AppleReauthorizing {
    func authorizationCode() async throws -> String? { "dev-authorization-code" }
}

extension APIClient {
    func devPersonas() async throws -> [DevPersona] {
        try await send(DevRoutes.personas, authenticated: false)
    }

    /// Mints an ordinary session for a seeded persona and returns its token.
    func devSignIn(persona: String) async throws -> String {
        let reply: DevToken = try await send(
            DevRoutes.signIn, method: "POST", body: DevSignInBody(persona: persona), authenticated: false
        )
        return reply.token
    }
}

extension AppState {
    /// Signs in as a persona. On failure (server down, not seeded, a typo in
    /// the id) the caller shows the error and whatever session was there is
    /// kept: no new session was minted, so there is nothing to undo, and
    /// signing out would cost the developer a working session (and revoke it
    /// on the server) because of a mistyped launch argument.
    @discardableResult
    func signIn(asPersona persona: String) async -> Bool {
        do {
            let token = try await api.devSignIn(persona: persona)
            await signIn(token: token)
            return true
        } catch {
            Logger(subsystem: "dev.myhumblecoder.nailspa", category: "dev")
                .error("Persona sign-in failed for \(persona, privacy: .public): \(String(describing: error), privacy: .public)")
            return false
        }
    }

    /// `-UITestResetSession` at launch: forget the stored session, offline-safe.
    func resetSessionForUITest() async {
        await signOut()
    }
}
#endif
