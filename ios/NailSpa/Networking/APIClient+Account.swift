import Foundation

/// The account itself (architecture §4 › Auth and account, ADR 0105).
extension APIClient {
    /// `DELETE /api/v1/me {confirm: "DELETE", appleAuthorizationCode?}`:
    /// `200 {ok: true}` once the server has committed the deletion. The code
    /// lets the server revoke Apple's tokens (ADR 0041); without one the
    /// account is deleted all the same. The owner gets `400
    /// owner_cannot_delete`. The token is not cleared here: `AppState` does
    /// that, with everything else of this person's, on the server's yes.
    func deleteAccount(appleAuthorizationCode: String?) async throws {
        let _: Ack = try await send(
            "/api/v1/me", method: "DELETE",
            body: DeleteAccountBody(confirm: "DELETE", appleAuthorizationCode: appleAuthorizationCode)
        )
    }
}

private struct DeleteAccountBody: Encodable {
    let confirm: String
    /// Left out when nil (the synthesised encoder skips nil optionals).
    let appleAuthorizationCode: String?
}
