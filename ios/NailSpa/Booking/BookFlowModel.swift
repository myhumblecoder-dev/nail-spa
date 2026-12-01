import Foundation
import Observation
import OSLog

/// The Visit tab's data: the caller's bookings and the studio facts the
/// screens format them with.
@MainActor
@Observable
final class VisitStore {
    enum Load: Equatable {
        case loading
        case loaded(BookingList)
        case failed
    }

    private(set) var load: Load = .loading
    private(set) var studio: Studio?
    /// The server has no "paused" field a client can read, so the app learns
    /// it from a `booking_paused` refusal and remembers it for the session.
    var paused: String?

    @ObservationIgnored let api: APIClient
    @ObservationIgnored private static let log = Logger(subsystem: "dev.myhumblecoder.nailspa", category: "booking")

    init(api: APIClient) {
        self.api = api
    }

    var calendar: StudioCalendar { StudioCalendar(timeZone: studio?.timezone ?? StudioCalendar.defaultZone) }
    var ownerName: String { studio?.ownerName ?? "Yoyo" }

    var upcoming: Booking? {
        if case .loaded(let list) = load { return list.upcoming.first }
        return nil
    }

    func refresh() async {
        do {
            async let bookings = api.bookings()
            if studio == nil { studio = try? await api.studio() }
            load = .loaded(try await bookings)
        } catch {
            Self.log.error("GET /api/v1/bookings failed: \(String(describing: error), privacy: .public)")
            // Keep what is on screen if a refresh fails; only a first load shows the error.
            if case .loaded = load { return }
            load = .failed
        }
    }
}

/// The Book sheet (ux-design §4.4): loads the window, then the chosen day's
/// times, and books. Every rule is the server's; this only sequences calls
/// and keeps the draft.
@MainActor
@Observable
final class BookFlowModel {
    enum Screen: Equatable {
        case loading
        case failed
        /// One visit at a time (ux §5): the existing visit instead of the grid.
        case alreadyBooked(Booking)
        case paused(String)
        case choosing
        case booked(Booking)
    }

    private(set) var screen: Screen = .loading
    private(set) var studio: Studio?
    private(set) var services: [Service] = []
    private(set) var days: [DayAvailability] = []
    private(set) var draft = BookingDraft()
    private var startsLoad = StartsLoad()
    /// Only the selected day's own request shows (and ends) the spinner.
    var startsLoading: Bool { startsLoad.isLoading(draft.date) }
    private(set) var startsFailed = false
    private(set) var isBooking = false
    /// The server's refusal message, shown verbatim.
    var message: String?
    /// Why a dimmed day can't be picked, after it was tapped.
    var dayNote: String?

    @ObservationIgnored private let api: APIClient
    @ObservationIgnored private let store: VisitStore
    @ObservationIgnored private static let log = Logger(subsystem: "dev.myhumblecoder.nailspa", category: "booking")

    init(store: VisitStore) {
        self.store = store
        self.api = store.api
        self.studio = store.studio
    }

    var calendar: StudioCalendar { StudioCalendar(timeZone: studio?.timezone ?? StudioCalendar.defaultZone) }
    var ownerName: String { studio?.ownerName ?? "Yoyo" }
    var months: [CalendarMonth] { calendar.months(for: days) }
    var isFullyBooked: Bool { !days.isEmpty && !days.contains { $0.state == .bookable } }
    var selectedService: Service? { services.first { $0.id == draft.serviceId } }

    func load() async {
        if let paused = store.paused {
            screen = .paused(paused)
            return
        }
        screen = .loading
        do {
            async let studio = api.studio()
            async let services = api.services()
            async let days = api.availability()
            async let bookings = api.bookings()
            let (s, m, d, b) = try await (studio, services, days, bookings)
            self.studio = s
            self.services = m
            self.days = d
            if let existing = b.upcoming.first {
                screen = .alreadyBooked(existing)
            } else {
                screen = .choosing
            }
        } catch {
            Self.log.error("Book sheet load failed: \(String(describing: error), privacy: .public)")
            screen = .failed
        }
    }

    func tap(_ cell: DayCell) {
        Task { await pick(cell) }
    }

    func pick(_ cell: DayCell) async {
        message = nil
        switch cell.kind {
        case .bookable:
            dayNote = nil
            guard cell.date != draft.date else { return }
            draft.selectDate(cell.date)
            await loadStarts(for: cell.date)
        case .closed: dayNote = "\(ownerName)'s closed that day."
        case .taken: dayNote = "That day's taken."
        case .today: dayNote = "Not bookable today."
        case .unavailable: dayNote = nil
        }
    }

    func selectTime(_ minute: Int) {
        message = nil
        draft.selectTime(minute)
    }

    func selectService(_ id: String) {
        message = nil
        draft.selectService(id)
    }

    func loadStarts(for date: String) async {
        startsLoad.begin(date)
        startsFailed = false
        defer { startsLoad.finish(date) }
        do {
            let starts = try await api.starts(on: date)
            draft.setStarts(starts, for: date)
        } catch APIError.server(_, "not_bookable", _) {
            // The day changed between the grid and the tap: redraw the grid.
            guard draft.date == date else { return }
            draft.clearDay()
            await refreshDays()
        } catch {
            Self.log.error("GET availability/\(date, privacy: .public) failed: \(String(describing: error), privacy: .public)")
            if draft.date == date { startsFailed = true }
        }
    }

    func refreshDays() async {
        do {
            days = try await api.availability()
        } catch {
            Self.log.error("GET availability failed: \(String(describing: error), privacy: .public)")
        }
    }

    func book() async {
        guard let request = draft.request, !isBooking else { return }
        isBooking = true
        defer { isBooking = false }
        message = nil
        do {
            let booking = try await api.book(request)
            screen = .booked(booking)
            await store.refresh()
        } catch APIError.server(_, let code, let text) {
            message = text ?? "Something went wrong on our side. Please try again."
            switch BookingRefusal.action(for: code) {
            case .refreshDays:
                draft.clearDay()
                await refreshDays()
            case .alreadyBooked:
                await store.refresh()
                if let existing = store.upcoming { screen = .alreadyBooked(existing) }
            case .paused:
                store.paused = message
                screen = .paused(message ?? "")
            case .reloadServices:
                draft.clearService()
                if let menu = try? await api.services() { services = menu }
                if let date = draft.date { await loadStarts(for: date) }
            case .reloadStarts:
                if let date = draft.date { await loadStarts(for: date) }
            case .stay:
                break
            }
        } catch {
            Self.log.error("POST bookings failed: \(String(describing: error), privacy: .public)")
            message = "Something went wrong on our side. Please try again."
        }
    }
}

extension StudioCalendar {
    /// Only until `/studio` answers; every studio date shows the same weekday
    /// in any zone, so this can't mislabel a day.
    static let defaultZone = "America/Los_Angeles"
}
