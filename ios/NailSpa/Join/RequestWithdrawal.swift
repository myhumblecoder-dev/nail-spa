import Foundation
import Observation

/// "Withdraw request" on "Request sent" (ADR 0119, ux-design §4.2 step 5):
/// take the pending request back, then the join form shows again for a
/// corrected one.
///
/// It reveals nothing about the request (ADR 0037): the offer is `/me`'s
/// `canWithdrawRequest`, worked out from the caller's own count, and the
/// answer is the same whatever happened to the request. The stage after it
/// is `/me`'s too, so a success only reloads it.
@MainActor
@Observable
final class RequestWithdrawal {
    enum State: Equatable {
        case idle
        case withdrawing
        /// Refused, with the line to show. `/me` reloads once it is read.
        case refused(String)
    }

    private(set) var state: State = .idle

    @ObservationIgnored private let send: @MainActor () async throws -> Stage
    @ObservationIgnored private let reload: @MainActor () async -> Void

    init(withdraw: @escaping @MainActor () async throws -> Stage, reload: @escaping @MainActor () async -> Void) {
        send = withdraw
        self.reload = reload
    }

    /// Only at `request_pending`, and only while the server offers it. A
    /// server from before ADR 0119 sends no flag, and has no withdraw.
    static func isOffered(to me: Me?) -> Bool {
        guard let me, me.stage == .requestPending else { return false }
        return me.canWithdrawRequest == true
    }

    func withdraw() async {
        guard state != .withdrawing else { return }
        state = .withdrawing
        do {
            _ = try await send()
            state = .idle
            // needs_door: RootView shows the join form.
            await reload()
        } catch {
            state = .refused(Self.message(for: error))
        }
    }

    /// The refusal was read. `/me` may have moved on (a decision landed
    /// first) or now says no more withdrawing (the cap).
    func dismiss() async {
        state = .idle
        await reload()
    }

    // MARK: - Words

    /// The server writes these two for the requester to read, about their
    /// own request only, so its words are shown. Any other code's text is
    /// never shown (ADR 0107).
    static let requesterFacingCodes: Set<String> = ["request_limit", "not_pending"]

    static let limitFallback = "You've sent as many requests as you can. This one stays with the studio."
    static let notPendingFallback = "There's no request to take back."

    static func message(for error: Error) -> String {
        guard case APIError.server(_, let code, let message) = error, requesterFacingCodes.contains(code) else {
            return ErrorCopy.generic
        }
        if let message, !message.isEmpty { return message }
        return code == "request_limit" ? limitFallback : notPendingFallback
    }

    /// The confirmation (ux-design §4.2 step 5). The number of requests is
    /// the server's rule, so it is not named here.
    static let confirmTitle = "Withdraw your request?"
    static let confirmMessage =
        "You can then send a corrected one. Each account can send only a few requests, so check the phrase and the names before you send again."
}
