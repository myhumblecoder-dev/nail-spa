import Foundation
import Observation

/// Yoyo's settings row as the Settings screens last loaded or saved it.
///
/// It holds the secret phrase and the studio address, so it lives here, in
/// memory only, and `AppState` clears it on background and at the end of a
/// session, as it does a client's shown address (ADR 0110). Nothing here is
/// logged.
@MainActor
@Observable
final class OwnerSettingsStore {
    private(set) var settings: OwnerSettings?
    /// Why the last load failed, in words for Yoyo; nil once one succeeds.
    private(set) var problem: String?

    /// Bumped by `clear`, so a load or save that lands after it is dropped
    /// rather than bringing the address back.
    @ObservationIgnored private var generation = 0
    @ObservationIgnored private let api: () -> APIClient

    init(api: @escaping () -> APIClient) {
        self.api = api
    }

    func load() async {
        let started = generation
        do {
            let loaded = try await api().ownerSettings()
            guard started == generation else { return }
            settings = loaded
            problem = nil
        } catch is CancellationError {
            return
        } catch {
            guard started == generation else { return }
            problem = SettingsError.message(for: error)
        }
    }

    /// Sends what changed and keeps the server's answer. Throws the server's
    /// refusal for the screen to show under the field; an untouched draft
    /// sends nothing.
    func save(_ draft: SettingsDraft) async throws {
        guard let settings else { return }
        let patch = draft.patch(against: settings)
        if patch.isEmpty { return }
        let started = generation
        let saved = try await api().updateOwnerSettings(patch)
        guard started == generation else { return }
        self.settings = saved
    }

    func clear() {
        generation += 1
        settings = nil
        problem = nil
    }
}
