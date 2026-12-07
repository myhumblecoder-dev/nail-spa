import Foundation

/// Door 2 (architecture §4, §5.4): the requester's one request, and the
/// member's vouch asks. Every refusal here is about the body or the caller,
/// never about what matched (ADR 0037).
extension APIClient {
    // MARK: - Requester

    /// Always `202` from needs_door, whatever the phrase or names matched.
    /// Only a malformed body is refused (`400 missing_fields`/`same_names`),
    /// which `JoinForm` checks first.
    func submitJoinRequest(_ body: JoinRequestBody) async throws -> Stage {
        let reply: JoinRequestReply = try await send("/api/v1/join-request", method: "POST", body: body)
        return reply.stage
    }

    /// Takes the caller's pending request back so they can send a corrected
    /// one (ADR 0119). No body. `200 {stage: "needs_door"}` whatever had
    /// happened to the request; `409 request_limit` at the cap and `409
    /// not_pending` once it was decided, each with a message for them.
    func withdrawJoinRequest() async throws -> Stage {
        let reply: JoinRequestReply = try await send("/api/v1/join-request", method: "DELETE")
        return reply.stage
    }

    // MARK: - Member

    /// My unanswered asks on requests still in time, oldest first.
    func confirmations() async throws -> [ConfirmationAsk] {
        let reply: ConfirmationAskList = try await send("/api/v1/confirmations")
        return reply.confirmations
    }

    /// `404 not_found` for anyone else's id, the same as a missing one.
    func confirmation(_ id: String) async throws -> Confirmation {
        try await send("/api/v1/confirmations/\(Self.encoded(id))")
    }

    /// Once only: `409 already_answered`, or `409 closed` once it was sorted.
    func answer(_ id: String, _ answer: ConfirmationAnswer) async throws -> Confirmation {
        try await send("/api/v1/confirmations/\(Self.encoded(id))", method: "POST", body: answer)
    }
}
