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
    /// Signs in as a persona; on failure (server down, not seeded) the app
    /// shows sign-in, where the picker says what went wrong.
    @discardableResult
    func signIn(asPersona persona: String) async -> Bool {
        do {
            let token = try await api.devSignIn(persona: persona)
            await signIn(token: token)
            return true
        } catch {
            Logger(subsystem: "dev.myhumblecoder.nailspa", category: "dev")
                .error("Persona sign-in failed for \(persona, privacy: .public): \(String(describing: error), privacy: .public)")
            await signOut()
            return false
        }
    }
}
#endif
