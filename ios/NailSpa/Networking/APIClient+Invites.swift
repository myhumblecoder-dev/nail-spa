import Foundation

/// Invites (architecture §4 "Getting in", §5.3). The friend's side previews
/// and redeems a link; the inviter's side lists, creates and revokes. The
/// first redeemer wins; every unusable link is one answer (ADR 0037, 0110).
extension APIClient {
    // MARK: - The friend

    /// Signed out on purpose: the friend opens the link before signing in.
    /// POST so the code stays out of access logs.
    func previewInvite(code: String) async throws -> InvitePreview {
        try await send("/api/v1/invites/preview", method: "POST", body: InviteCode(code: code), authenticated: false)
    }

    /// `200 {stage, me}` when admitted, or as a no-op for a member. The body
    /// is not read: the app reloads `/me` (ADR 0032). Refusals are
    /// `403 invite_not_valid` (every unusable link, one answer) and
    /// `409 needs_terms`, then `409 needs_name` for a caller with no name yet.
    func redeemInvite(code: String) async throws {
        let _: InviteIgnored = try await send("/api/v1/invites/redeem", method: "POST", body: InviteCode(code: code))
    }

    // MARK: - The inviter

    /// Mine, newest first, and the setting's `inviteTtlDays` when the server
    /// sends it.
    func invites() async throws -> InviteList {
        try await send("/api/v1/invites")
    }

    /// `{name}` → the invite and its link, returned once for the share sheet.
    /// The server sends nothing: sharing the link is the only way it travels.
    func createInvite(_ invite: NewInvite) async throws -> CreatedInvite {
        try await send("/api/v1/invites", method: "POST", body: invite)
    }

    /// `404 not_found` for one already used, or not mine.
    func revokeInvite(id: String) async throws -> Invite {
        let reply: InviteReply = try await send("/api/v1/invites/\(Self.encoded(id))", method: "DELETE")
        return reply.invite
    }
}

private struct InviteCode: Encodable {
    let code: String
}

/// A reply whose body the app does not need: decodes from any JSON object.
private struct InviteIgnored: Decodable {
    init(from decoder: Decoder) throws {}
}
