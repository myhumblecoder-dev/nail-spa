import Foundation
import Observation
import OSLog

/// The name on Account (ux-design §3.3, §5 "Save failed: inline under
/// field"). Checked with the server's person-name rule before it is sent,
/// as on the terms screen; the server stays the authority (`400 bad_name`).
@MainActor
@Observable
final class AccountNameModel {
    static let saveFailed = "Couldn't save your name. Please try again."

    var name: String {
        didSet { if name != oldValue { problem = nil } }
    }
    /// Under the field, not in a banner: it is about the field.
    private(set) var problem: String?
    private(set) var isSaving = false

    @ObservationIgnored private let appState: AppState
    @ObservationIgnored private static let log = Logger(subsystem: "dev.myhumblecoder.nailspa", category: "account")

    init(appState: AppState) {
        self.appState = appState
        name = appState.me?.name ?? ""
    }

    /// Save shows only once the field says something other than the name
    /// the server holds.
    var canSave: Bool {
        !isSaving && MessageDraft.trim(name) != (appState.me?.name ?? "")
    }

    func save() async {
        guard !isSaving else { return }
        if MessageDraft.trim(name).isEmpty {
            problem = ErrorCopy.needsName
            return
        }
        guard let clean = PersonName.clean(name, min: 1) else {
            problem = ErrorCopy.badName
            return
        }
        isSaving = true
        defer { isSaving = false }
        do {
            try await appState.updateName(clean)
            // What the server kept, which is what Account shows from now on.
            name = appState.me?.name ?? clean
            problem = nil
        } catch APIError.server(400, "bad_name", _) {
            problem = ErrorCopy.badName
        } catch {
            Self.log.error("PATCH /api/v1/me failed: \(String(describing: error), privacy: .public)")
            problem = Self.saveFailed
        }
    }
}
