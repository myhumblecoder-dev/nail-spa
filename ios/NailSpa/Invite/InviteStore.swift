import Foundation
import Observation
import OSLog

/// The Invite tab's state: the form, the invite just sent (for "Invite sent"
/// and the share sheet), and my invites. The same store serves Yoyo from
/// People's "+" (S8.2): nothing in it depends on the role.
@MainActor
@Observable
final class InviteStore {
    enum Load: Equatable {
        case loading
        case loaded
        case failed
    }

    var form = InviteForm()
    private(set) var invites: [Invite] = []
    private(set) var load: Load = .loading
    /// The invite just created and its link, shown once with Share.
    private(set) var sent: CreatedInvite?
    private(set) var problem: String?
    private(set) var isSending = false
    /// A revoke that failed for a reason other than "already gone".
    private(set) var listProblem: String?

    /// The link the share sheet is open with. Set the moment a link is
    /// created (ux-design §4.1a: "The app then opens the iOS share sheet"):
    /// sharing it is the only way it reaches the friend (ADR 0110).
    private(set) var sharing: CreatedInvite?
    /// The setting's `inviteTtlDays`, once a created invite has shown it
    /// (`InviteCopy.ttlDays`); nil until then, and the footnote waits.
    private(set) var ttlDays: Int?

    @ObservationIgnored private let api: APIClient
    @ObservationIgnored private let now: () -> Date
    @ObservationIgnored private let refreshMe: @MainActor () async -> Void
    @ObservationIgnored private static let log = Logger(subsystem: "dev.myhumblecoder.nailspa", category: "invites")

    /// `refreshMe` runs after a `403 cannot_invite`: `/me` was stale, and
    /// reloading it takes the tab away (ADR 0066).
    init(api: APIClient, now: @escaping () -> Date = Date.init, refreshMe: @escaping @MainActor () async -> Void = {}) {
        self.api = api
        self.now = now
        self.refreshMe = refreshMe
    }

    /// The share sheet closed, shared or not: "Invite sent" and its Share
    /// button stay, so the link can be sent again.
    func shareDismissed() {
        sharing = nil
    }

    func refresh() async {
        do {
            invites = try await api.invites()
            load = .loaded
        } catch {
            Self.log.error("GET /api/v1/invites failed: \(String(describing: error), privacy: .public)")
            if load != .loaded { load = .failed }
        }
    }

    func send() async {
        guard !isSending else { return }
        switch form.validated() {
        case .failure(let problem):
            self.problem = problem.message
        case .success(let body):
            problem = nil
            isSending = true
            defer { isSending = false }
            do {
                let created = try await api.createInvite(body)
                sent = created
                sharing = created
                if let days = InviteCopy.ttlDays(expiresAt: created.invite.expiresAt, now: now()) { ttlDays = days }
                form = InviteForm()
                invites.removeAll { $0.id == created.invite.id }
                invites.insert(created.invite, at: 0)
                load = .loaded
            } catch {
                problem = ErrorCopy.invite(error)
                if case .server(_, "cannot_invite", _)? = error as? APIError { await refreshMe() }
            }
        }
    }

    /// Back to an empty form after "Invite sent".
    func inviteAnother() {
        sent = nil
        problem = nil
    }

    func revoke(_ invite: Invite) async {
        listProblem = nil
        do {
            let revoked = try await api.revokeInvite(id: invite.id)
            if let index = invites.firstIndex(where: { $0.id == revoked.id }) { invites[index] = revoked }
        } catch {
            // Used or gone meanwhile (the one 404): the list says what it is now.
            if case .server(404, _, _)? = error as? APIError {
                await refresh()
            } else {
                listProblem = ErrorCopy.generic
            }
        }
    }
}
