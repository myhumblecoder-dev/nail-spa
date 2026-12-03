import Foundation

/// The phone and terms steps (architecture §4, §2.5). Each answer is followed
/// by a `/me` reload, so the stage that comes next is always the server's
/// (ADR 0032); these calls return only what that reload cannot know.
extension APIClient {
    /// `200 {sent: true}` for every well-formed US number, whoever holds it
    /// (ADR 0037). The body is not read: any 2xx is a send.
    func startPhoneVerification(phone: String) async throws {
        let _: Ignored = try await send("/api/v1/phone/start", method: "POST", body: PhoneStartBody(phone: phone))
    }

    /// `{me}`, or `{token, expires, me}` when the number linked this sign-in
    /// to the member who holds it (ADR 0031): the old session is gone then.
    func checkPhoneVerification(phone: String, code: String, name: String) async throws -> PhoneCheckReply {
        try await send("/api/v1/phone/check", method: "POST", body: PhoneCheckBody(phone: phone, code: code, name: name))
    }

    /// The current studio terms and their version (`termsDto`, ADR 0034).
    func terms() async throws -> Terms {
        try await send("/api/v1/terms")
    }

    /// Accepts `version`, which must be the current one (`409 terms_changed`
    /// otherwise). The reply is `meDto`, but the app reloads `/me` anyway.
    func acceptTerms(version: Int) async throws {
        let _: Ignored = try await send("/api/v1/terms/accept", method: "POST", body: TermsAcceptBody(version: version))
    }
}

private struct PhoneStartBody: Encodable {
    let phone: String
}

private struct PhoneCheckBody: Encodable {
    let phone: String
    let code: String
    let name: String
}

private struct TermsAcceptBody: Encodable {
    let version: Int
}

/// A reply whose body the app does not need: decodes from any JSON object.
private struct Ignored: Decodable {
    init(from decoder: Decoder) throws {}
}
