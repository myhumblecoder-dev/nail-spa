import Foundation
import Observation
import OSLog

/// What "Show address" fetched, per booking (ADR 0110, ux-design §4.11).
///
/// The studio is Yoyo's home, so the address lives here and nowhere else:
/// in memory, for as long as the app is in front and the same person is
/// signed in. `AppState` owns the one instance and clears it on background
/// and at the end of a session. Nothing here is logged.
@MainActor
@Observable
final class AddressReveal {
    enum State: Equatable {
        case loading
        case shown(StudioAddress)
        /// The route's `404`: one neutral line, whatever the reason.
        case unavailable
        /// Not a refusal (offline, a server error): the button stays.
        case failed
    }

    private var states: [String: State] = [:]
    /// Bumped by `clear`, so a fetch that answers after it is dropped.
    @ObservationIgnored private var generation = 0
    @ObservationIgnored private let fetch: @MainActor (String) async throws -> StudioAddress
    @ObservationIgnored private static let log = Logger(subsystem: "dev.myhumblecoder.nailspa", category: "address")

    init(fetch: @escaping @MainActor (String) async throws -> StudioAddress) {
        self.fetch = fetch
    }

    func state(for bookingId: String) -> State? {
        states[bookingId]
    }

    /// Asks the server each time: it decides whether the window is open.
    func show(_ bookingId: String) async {
        if states[bookingId] == .loading { return }
        let started = generation
        states[bookingId] = .loading
        let next: State
        do {
            next = .shown(try await fetch(bookingId))
        } catch let error as APIError where error.isNotFound {
            next = .unavailable
        } catch {
            // The error only: never the body or the address.
            Self.log.error("GET address failed: \(String(describing: error), privacy: .public)")
            next = .failed
        }
        guard generation == started else { return }
        states[bookingId] = next
    }

    /// Background, sign-out, a 401: forget every address, and any answer
    /// still on its way.
    func clear() {
        generation += 1
        states = [:]
    }

    /// After a reload: a booking the server no longer offers it for (the
    /// window closed, the visit was cancelled) loses what was shown.
    func keep(only bookingIds: Set<String>) {
        states = states.filter { bookingIds.contains($0.key) }
    }
}
