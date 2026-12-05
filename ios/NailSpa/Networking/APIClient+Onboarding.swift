import Foundation

/// The terms step and its name field (architecture §4, §2.5; ADR 0110). Each
/// answer is followed by a `/me` reload, so the stage that comes next is
/// always the server's (ADR 0032); these calls return only what that reload
/// cannot know.
extension APIClient {
    /// The current studio terms and their version (`termsDto`, ADR 0034).
    func terms() async throws -> Terms {
        try await send("/api/v1/terms")
    }

    /// Accepts `version`, which must be the current one (`409 terms_changed`
    /// otherwise), and needs a name on the account (`409 needs_name`). The
    /// reply is `meDto`, but the app reloads `/me` anyway.
    func acceptTerms(version: Int) async throws {
        let _: Ignored = try await send("/api/v1/terms/accept", method: "POST", body: TermsAcceptBody(version: version))
    }

    /// `PATCH /api/v1/me {name}`: my name, 1–60 characters under the
    /// person-name rule (`400 bad_name` otherwise). Answers `meDto`.
    @discardableResult
    func updateName(_ name: String) async throws -> Me {
        try await send("/api/v1/me", method: "PATCH", body: NameBody(name: name))
    }
}

private struct TermsAcceptBody: Encodable {
    let version: Int
}

private struct NameBody: Encodable {
    let name: String
}

/// A reply whose body the app does not need: decodes from any JSON object.
private struct Ignored: Decodable {
    init(from decoder: Decoder) throws {}
}
