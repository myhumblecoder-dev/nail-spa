import Foundation
import Observation

/// Yoyo's three Requests lists and the People badge (ux-design §3.4, §4.6).
/// Owned by OwnerTabs, so the badge shows whichever tab is selected. The
/// lists are the server's, in its order; nothing here filters or counts
/// beyond the Ready list's length.
@MainActor
@Observable
final class RequestsStore {
    enum Load: Equatable {
        case loading
        case loaded
        case failed(String)
    }

    private(set) var lists: [RequestFilter: [OwnerRequestSummary]] = [:]
    private(set) var loads: [RequestFilter: Load] = [:]
    private(set) var studio: Studio?

    @ObservationIgnored private let api: APIClient

    init(api: APIClient) {
        self.api = api
    }

    /// Instants (asked, due, decided) are shown in the studio's zone.
    var calendar: StudioCalendar { StudioCalendar(timeZone: studio?.timezone ?? StudioCalendar.defaultZone) }

    /// The People badge: cards ready for her (ADR 0065).
    var readyCount: Int { lists[.ready]?.count ?? 0 }

    func list(_ filter: RequestFilter) -> [OwnerRequestSummary] { lists[filter] ?? [] }

    func load(_ filter: RequestFilter) -> Load { loads[filter] ?? .loading }

    func refresh(_ filter: RequestFilter) async {
        if studio == nil { studio = try? await api.studio() }
        do {
            lists[filter] = try await api.ownerRequests(filter)
            loads[filter] = .loaded
        } catch is CancellationError {
            return
        } catch let error as URLError where error.code == .cancelled {
            return
        } catch {
            // A failed refresh keeps the rows already on screen.
            if lists[filter] == nil { loads[filter] = .failed(OwnerError.message(for: error)) }
        }
    }
}
