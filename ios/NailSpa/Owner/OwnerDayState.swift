import Foundation

/// What Yoyo can do with a day and its visit (epics S9.6).
///
/// The server's transition table is the rule (`ownerTransition`, ADR 0083):
/// this only picks which buttons are worth showing, and a refusal still comes
/// back as `409 bad_transition` with a message the screen shows. "Today" is
/// always the server's (`OwnerToday.date`), never the phone's clock.
enum OwnerDayState {
    static func actions(for booking: OwnerBooking, today: String) -> [OwnerAction] {
        let dayHasCome = booking.date <= today
        // Payment is its own axis (ADR 0083): `unpaid` clears any visit's
        // payment; `paid` is for a booked or completed visit whose day has
        // come. Being paid never hides the status actions.
        let payment: [OwnerAction] = booking.isPaid
            ? [.unpaid]
            : ((booking.status == .booked || booking.status == .completed) && dayHasCome ? [.paid] : [])
        switch booking.status {
        case .booked:
            // On the day itself these are offered although the start time may
            // not have passed: only the server knows the studio's minute, and
            // it refuses an early tap with its own message.
            let outcomes: [OwnerAction] = dayHasCome ? [.complete, .noShow] : []
            // A past unmarked visit is completed or missed, never cancelled.
            let cancel: [OwnerAction] = booking.date >= today ? [.cancel] : []
            return outcomes + payment + cancel
        case .completed, .cancelled:
            return payment
        case .noShow:
            // The one undo: completing a no-show takes the miss back off.
            return [.complete] + payment
        case .unknown:
            return []
        }
    }

    static func title(_ action: OwnerAction, for booking: OwnerBooking) -> String {
        switch action {
        case .complete: booking.status == .noShow ? "Undo no-show" : "Mark completed"
        case .noShow: "No-show"
        case .paid: "Mark paid"
        case .unpaid: "Mark unpaid"
        case .cancel: "Cancel visit"
        }
    }

    /// Status is always a word, never colour alone (ux-design §2.1).
    static func statusLabel(_ booking: OwnerBooking) -> String {
        switch booking.status {
        case .booked: "Booked"
        case .completed: "Completed"
        case .noShow: "No-show"
        case .cancelled: "Cancelled"
        case .unknown: "Updated"
        }
    }

    /// "Paid" once marked; "Unpaid" once the visit is owed (completed, or
    /// booked on a day that has passed). Nothing before then.
    static func paymentLabel(_ booking: OwnerBooking, today: String) -> String? {
        if booking.isPaid { return "Paid" }
        switch booking.status {
        case .completed: return "Unpaid"
        case .booked: return booking.date < today ? "Unpaid" : nil
        default: return nil
        }
    }

    /// "Kara Lee · 10:30am · Gel manicure · $45".
    static func summary(_ booking: OwnerBooking) -> String {
        [booking.clientName, OwnerFormat.time(booking.startMinute), booking.serviceName,
         OwnerFormat.price(cents: booking.priceCents)].joined(separator: " · ")
    }

    /// The visit card read as one element (ux §7).
    static func spokenSummary(_ booking: OwnerBooking, today: String) -> String {
        var parts = [
            booking.clientName,
            "\(OwnerFormat.spokenDate(booking.date)) at \(OwnerFormat.spokenTime(booking.startMinute))",
            booking.serviceName,
            OwnerFormat.spokenPrice(cents: booking.priceCents),
            statusLabel(booking),
        ]
        if let paid = paymentLabel(booking, today: today) { parts.append(paid) }
        return parts.joined(separator: ", ")
    }

    static let cancelFirst = "Cancel the booking first to close this day."

    /// Closing is offered from today on; a past day is history.
    static func closing(_ day: OwnerDay, today: String) -> DayClosing {
        guard day.date >= today else { return .none }
        if day.closed { return .canReopen }
        // Only a BOOKED visit blocks: a completed one leaves the rest of
        // today free to close (ADR 0083). The server checks again under lock.
        if day.booking?.status == .booked { return .blocked(cancelFirst) }
        return .canClose
    }
}

enum DayClosing: Equatable {
    case canClose
    case canReopen
    /// Closing would be refused; the text says why.
    case blocked(String)
    /// A past day: nothing to offer.
    case none
}

/// What a failed owner call says on screen: the server's message when it
/// sent one (every v1 refusal does), else the generic line (ux §6.3).
enum OwnerError {
    static let generic = "Something went wrong on our side. Please try again."

    static func message(for error: Error) -> String {
        if case APIError.server(_, _, let message?) = error, !message.isEmpty { return message }
        return generic
    }
}

/// The outcome of closing a range: which days closed and where it stopped.
struct RangeResult: Equatable {
    var closed: [String]
    var stoppedAt: String?
    var message: String
}

/// Closing a range is one PUT per day (the server has no range call). It
/// stops at the first day that can't be closed, usually one a client holds,
/// and says so, rather than leaving a patchwork she has to work out.
enum RangeCloser {
    /// Days in `alreadyClosed` are left alone: a PUT would replace their
    /// note ("Family", "Away") with none.
    static func close(dates: [String], alreadyClosed: Set<String> = [], put: (String) async throws -> Void) async -> RangeResult {
        var closed: [String] = []
        let skipped = dates.filter(alreadyClosed.contains)
        if !dates.isEmpty && skipped.count == dates.count {
            return RangeResult(closed: [], stoppedAt: nil, message: "Those days are already closed.")
        }
        let kept = skipped.isEmpty ? "" : skipped.count == 1
            ? " 1 day was already closed and keeps its note."
            : " \(skipped.count) days were already closed and keep their notes."
        for date in dates where !alreadyClosed.contains(date) {
            do {
                try await put(date)
                closed.append(date)
            } catch {
                let done = closed.isEmpty ? "Nothing closed." : "\(closedText(closed))."
                return RangeResult(
                    closed: closed, stoppedAt: date,
                    message: "\(done) Stopped at \(OwnerFormat.date(date)): \(OwnerError.message(for: error))"
                )
            }
        }
        return RangeResult(closed: closed, stoppedAt: nil, message: closed.isEmpty ? "Nothing to close." : "\(closedText(closed)).\(kept)")
    }

    private static func closedText(_ closed: [String]) -> String {
        guard let first = closed.first, let last = closed.last else { return "" }
        return first == last
            ? "Closed \(OwnerFormat.date(first))"
            : "Closed \(OwnerFormat.date(first)) – \(OwnerFormat.date(last))"
    }
}

/// Where an owner link or push tap lands (ux-design §4.10, architecture §4):
/// `/owner/today` and `/owner/calendar/<date>`. S4.3's Router hands these to
/// `OwnerNavigation`; parsing lives here so it is tested with the screens.
enum OwnerDestination: Equatable {
    case today
    case calendar(date: String?)

    init?(path: String) {
        let parts = path.split(separator: "/").map(String.init)
        guard parts.first == "owner", parts.count >= 2 else { return nil }
        switch (parts[1], parts.count) {
        case ("today", 2): self = .today
        case ("calendar", 2): self = .calendar(date: nil)
        case ("calendar", 3) where StudioDates.isDate(parts[2]): self = .calendar(date: parts[2])
        default: return nil
        }
    }
}
