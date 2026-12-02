import Foundation

/// "Pay Yoyo on Venmo" (ux-design §4.9). The amount is the booking's price
/// snapshot (ADR 0046), never the live menu. Payment happens in Venmo; the
/// app only opens it (AGENTS.md: no payments in the app).
struct VenmoLink: Equatable {
    /// Opens the Venmo app with the payment filled in.
    let app: URL
    /// The handle's page on venmo.com, for a phone without the Venmo app.
    let web: URL

    /// Nil when Yoyo hasn't set a handle: then there is nothing to open.
    init?(handle: String?, priceCents: Int, date: String, calendar: StudioCalendar) {
        guard let handle, !handle.isEmpty else { return nil }
        var app = URLComponents()
        app.scheme = "venmo"
        app.host = "paycharge"
        app.queryItems = [
            URLQueryItem(name: "txn", value: "pay"),
            URLQueryItem(name: "recipients", value: handle),
            URLQueryItem(name: "amount", value: Self.amount(cents: priceCents)),
            URLQueryItem(name: "note", value: "Nails \(SlotFormatter.date(date, in: calendar))"),
        ]
        var web = URLComponents()
        web.scheme = "https"
        web.host = "venmo.com"
        web.path = "/\(handle)"
        guard let appURL = app.url, let webURL = web.url else { return nil }
        self.app = appURL
        self.web = webURL
    }

    /// Venmo's `amount` is dollars: `4500 → "45"`, `4550 → "45.50"`.
    private static func amount(cents: Int) -> String {
        cents % 100 == 0 ? "\(cents / 100)" : String(format: "%d.%02d", cents / 100, cents % 100)
    }
}

/// The pay card's words (ux-design §4.9).
enum PayCopy {
    static func thanks(priceCents: Int) -> String {
        "Thanks for coming in! Total \(SlotFormatter.price(cents: priceCents))."
    }

    static func button(ownerName: String) -> String {
        "Pay \(ownerName) on Venmo"
    }

    static func otherWay(ownerName: String) -> String {
        "Paid another way? No need to do anything — \(ownerName) will mark it."
    }
}

/// What the appointment card offers. Decided by the server's `canChange`
/// alone (ADR 0007, ADR 0092): the phone does no date maths.
enum VisitActions: Equatable {
    case changeOrCancel
    /// Visit day: the card says why and offers a message instead.
    case messageOwner(String)
    case none

    static func `for`(_ booking: Booking, ownerName: String) -> VisitActions {
        if booking.canChange { return .changeOrCancel }
        // An upcoming BOOKED visit the client can't change is today's; once
        // it has ended (canPay) the pay card takes over instead.
        guard booking.status == .booked, !booking.canPay else { return .none }
        return .messageOwner("It's your visit day, so please message \(ownerName) to change it.")
    }
}

/// The word at the end of a past-visit row.
enum PastVisitWord {
    /// What the list shows: visits that happened or were missed. A cancelled
    /// booking was never a visit (ADR 0092).
    static func listed(_ past: [Booking]) -> [Booking] {
        past.filter { $0.status != .cancelled }
    }

    static func `for`(_ booking: Booking) -> String {
        switch booking.status {
        case .cancelled: "Cancelled"
        case .noShow: "Missed"
        default: booking.paid ? "Paid" : "Unpaid"
        }
    }
}
