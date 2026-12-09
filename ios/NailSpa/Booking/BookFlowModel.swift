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
    /// The no-show pause notice. From `/me`'s `bookingPaused`; a server
    /// without that field leaves it to a `booking_paused` refusal, which the
    /// Book sheet records here for the session.
    var paused: String?
    /// One line after an action on the card: "Your visit is cancelled…".
    private(set) var notice: String?
    /// The server's refusal of that action, in its own words.
    private(set) var error: String?
    private(set) var isCancelling = false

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

    var pausedMessage: String { "Booking is paused on your account. Message \(ownerName) and she'll sort it out." }

    func refresh() async {
        do {
            async let bookings = api.bookings()
            async let me = api.me()
            if studio == nil { studio = try? await api.studio() }
            load = .loaded(try await bookings)
            // nil from a server that doesn't send it: keep what a refusal taught us.
            if let isPaused = (try? await me)?.bookingPaused {
                paused = isPaused ? pausedMessage : nil
            }
        } catch {
            Self.log.error("GET /api/v1/bookings failed: \(String(describing: error), privacy: .public)")
            // Keep what is on screen if a refresh fails; only a first load shows the error.
            if case .loaded = load { return }
            load = .failed
        }
    }

    /// Cancel visit, after the confirmation (ux-design §4.5): DELETE, then
    /// the card reloads from the server either way.
    func cancel(_ booking: Booking) async {
        guard !isCancelling else { return }
        isCancelling = true
        defer { isCancelling = false }
        notice = nil
        error = nil
        do {
            _ = try await api.cancel(booking.id)
            notice = "Your visit is cancelled. Book again anytime."
        } catch APIError.server(_, _, let message) {
            error = message ?? Self.genericError
        } catch {
            Self.log.error("DELETE bookings failed: \(String(describing: error), privacy: .public)")
            self.error = Self.genericError
        }
        await refresh()
    }

    /// A visit was booked or moved: what the card said about the last one goes.
    func visitChanged() {
        notice = nil
        error = nil
    }

    static let genericError = "Something went wrong on our side. Please try again."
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
    /// The server's `menuFits` (ADR 0120): false when no service fits the day.
    private(set) var menuFits = true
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

    /// The visit being moved (Change, ux-design §4.5), or nil to book a new one.
    @ObservationIgnored let changing: Booking?
    /// The menu item matching the visit's service, picked for it on open.
    /// Matched by name: the booking carries the service as it was booked
    /// (ADR 0046), not its id. Nil if it has been renamed or retired.
    @ObservationIgnored private var currentServiceId: String?

    @ObservationIgnored private let onNewBooking: @MainActor () -> Void

    init(store: VisitStore, changing: Booking? = nil, onNewBooking: @escaping @MainActor () -> Void = {}) {
        self.store = store
        self.onNewBooking = onNewBooking
        self.api = store.api
        self.studio = store.studio
        self.changing = changing
        self.followsSteps = changing == nil
    }

    /// Whether the sheet scrolls each newly revealed step into view. Not
    /// while Change has only prefilled the visit: the day grid must stay in
    /// view for the user's first pick.
    private(set) var followsSteps: Bool

    var submitTitle: String { changing == nil ? "Book" : "Move my visit" }

    /// Moving to exactly where it is would be a no-op, so it waits for a change.
    var canSubmit: Bool {
        guard draft.isComplete, !isBooking else { return false }
        guard let changing else { return true }
        return draft.date != changing.date || draft.startMinute != changing.startMinute
            || draft.serviceId != currentServiceId
    }

    func doneTitle(for booking: Booking) -> String {
        changing == nil
            ? SlotFormatter.bookedMessage(date: booking.date, startMinute: booking.startMinute, in: calendar)
            : SlotFormatter.movedMessage(date: booking.date, startMinute: booking.startMinute, in: calendar)
    }

    var calendar: StudioCalendar { StudioCalendar(timeZone: studio?.timezone ?? StudioCalendar.defaultZone) }
    var ownerName: String { studio?.ownerName ?? "Yoyo" }
    var months: [CalendarMonth] { calendar.months(for: days) }
    /// Why the window has no day to pick, or nil when it has one (#197).
    enum ClosedWindow: Equatable {
        /// Nothing on the menu can be booked: not a busy diary.
        case notTakingBookings
        /// Every day is closed or taken.
        case fullyBooked
    }

    var closedWindow: ClosedWindow? {
        if !menuFits { return .notTakingBookings }
        return !days.isEmpty && !days.contains { $0.state == .bookable } ? .fullyBooked : nil
    }

    var closedWindowText: String? {
        switch closedWindow {
        case .notTakingBookings:
            return "\(ownerName) isn't taking bookings yet."
        case .fullyBooked:
            let weeks = max(1, (studio?.bookingWindowDays ?? 28) / 7)
            return "\(ownerName)'s fully booked for the next \(weeks) weeks. New days open each morning."
        case nil:
            return nil
        }
    }
    var selectedService: Service? { services.first { $0.id == draft.serviceId } }

    func load() async {
        if let paused = store.paused {
            screen = .paused(paused)
            return
        }
        screen = .loading
        do {
            if let changing {
                async let studio = api.studio()
                async let services = api.services()
                async let days = api.availability(excluding: changing.id)
                let (s, m, d) = try await (studio, services, days)
                self.studio = s
                self.services = m
                setWindow(d)
                screen = .choosing
                await prefill(from: changing)
                return
            }
            async let studio = api.studio()
            async let services = api.services()
            async let days = api.availability()
            async let bookings = api.bookings()
            let (s, m, d, b) = try await (studio, services, days, bookings)
            self.studio = s
            self.services = m
            setWindow(d)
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

    /// The current slot shows as selected (ux-design §4.5), as far as the
    /// server still offers it.
    private func prefill(from booking: Booking) async {
        currentServiceId = services.first { $0.name == booking.serviceName }?.id
        guard days.contains(where: { $0.date == booking.date && $0.state == .bookable }) else { return }
        draft.selectDate(booking.date)
        await loadStarts(for: booking.date)
        draft.selectTime(booking.startMinute)
        if let currentServiceId { draft.selectService(currentServiceId) }
    }

    func tap(_ cell: DayCell) {
        Task { await pick(cell) }
    }

    func pick(_ cell: DayCell) async {
        message = nil
        followsSteps = true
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
        followsSteps = true
        draft.selectTime(minute)
        // A new day starts the draft afresh; when moving, the visit's own
        // service comes back as soon as the new start fits it.
        if draft.serviceId == nil, let currentServiceId { draft.selectService(currentServiceId) }
    }

    func selectService(_ id: String) {
        message = nil
        followsSteps = true
        draft.selectService(id)
    }

    func loadStarts(for date: String) async {
        startsLoad.begin(date)
        startsFailed = false
        defer { startsLoad.finish(date) }
        do {
            let starts = try await fetchStarts(on: date)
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
            setWindow(try await fetchDays())
        } catch {
            Self.log.error("GET availability failed: \(String(describing: error), privacy: .public)")
        }
    }

    private func setWindow(_ window: AvailabilityDates) {
        days = window.dates
        menuFits = window.menuFits
    }

    private func fetchDays() async throws -> AvailabilityDates {
        if let changing { return try await api.availability(excluding: changing.id) }
        return try await api.availability()
    }

    private func fetchStarts(on date: String) async throws -> [StartTime] {
        if let changing { return try await api.starts(on: date, excluding: changing.id) }
        return try await api.starts(on: date)
    }

    /// Book, or Move my visit when changing (`PATCH`; the old slot is released
    /// only when the new one is won).
    func book() async {
        guard let request = draft.request, canSubmit else { return }
        isBooking = true
        defer { isBooking = false }
        message = nil
        do {
            let booking: Booking
            if let changing {
                // An unchanged service is left out, so the visit keeps its price.
                let serviceId = request.serviceId == currentServiceId ? nil : request.serviceId
                booking = try await api.change(
                    changing.id, ChangeBooking(serviceId: serviceId, date: request.date, startMinute: request.startMinute)
                )
            } else {
                booking = try await api.book(request)
            }
            screen = .booked(booking)
            // The first-booking fallback ask (ADR 0110 Q8) follows a booking
            // the server accepted, so the reminder has somewhere to go. A
            // move is not a booking: the person was asked when they booked.
            if changing == nil { onNewBooking() }
            store.visitChanged()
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
            Self.log.error("Book or move failed: \(String(describing: error), privacy: .public)")
            message = "Something went wrong on our side. Please try again."
        }
    }
}

extension StudioCalendar {
    /// Only until `/studio` answers; every studio date shows the same weekday
    /// in any zone, so this can't mislabel a day.
    static let defaultZone = "America/Los_Angeles"
}
