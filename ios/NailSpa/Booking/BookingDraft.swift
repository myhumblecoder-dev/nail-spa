import Foundation

/// The client's picks in the Book sheet: day → time → service (ADR 0067).
///
/// What fits is the server's answer: a service is allowed at a start only if
/// that start's `serviceIds` lists it. No duration maths on the phone, so the
/// app can't disagree with the server about closing time.
struct BookingDraft: Equatable {
    private(set) var date: String?
    private(set) var startMinute: Int?
    private(set) var serviceId: String?
    /// The chosen day's start times, from `GET /availability/<date>`.
    private(set) var starts: [StartTime] = []

    var isComplete: Bool { request != nil }

    var request: NewBooking? {
        guard let date, let startMinute, let serviceId else { return nil }
        return NewBooking(serviceId: serviceId, date: date, startMinute: startMinute)
    }

    /// A new day: its times aren't known yet, so time and service go too.
    mutating func selectDate(_ date: String) {
        self = BookingDraft()
        self.date = date
    }

    /// Ignored unless they are for the day still selected: a slow reply for
    /// the day tapped before must not fill in this day's times.
    mutating func setStarts(_ starts: [StartTime], for date: String) {
        guard date == self.date else { return }
        self.starts = starts
    }

    /// Keeps the service if it still fits the new time, else clears it
    /// (ux-design §4.4). A time the server didn't offer is ignored.
    mutating func selectTime(_ minute: Int) {
        guard starts.contains(where: { $0.minute == minute }) else { return }
        startMinute = minute
        if let serviceId, !fits(serviceId, at: minute) { self.serviceId = nil }
    }

    /// False (and nothing chosen) without a time, or for a service too long for it.
    @discardableResult
    mutating func selectService(_ id: String) -> Bool {
        guard let startMinute, fits(id, at: startMinute) else { return false }
        serviceId = id
        return true
    }

    /// Back to nothing picked, after the day turned out to be gone.
    mutating func clearDay() {
        self = BookingDraft()
    }

    func fits(_ serviceId: String, at minute: Int) -> Bool {
        starts.first { $0.minute == minute }?.serviceIds.contains(serviceId) ?? false
    }
}

/// What the Book sheet does with a refusal's `code`. The `message` is always
/// shown as the server wrote it; this only decides what else happens.
enum BookingRefusal: Equatable {
    /// The grid is out of date (lost race, newly closed, outside the window,
    /// a day gone between grid and times): reload it and clear the day.
    case refreshDays
    /// One visit at a time: show the existing visit instead.
    case alreadyBooked
    /// No-show pause: show the paused state.
    case paused
    /// The service was retired meanwhile: reload the menu.
    case reloadServices
    /// Show the message; keep the user's choices.
    case stay

    static func action(for code: String) -> BookingRefusal {
        switch code {
        case "day_taken", "day_closed", "outside_window", "not_bookable": .refreshDays
        case "max_upcoming": .alreadyBooked
        case "booking_paused": .paused
        case "service_unavailable": .reloadServices
        default: .stay
        }
    }
}
