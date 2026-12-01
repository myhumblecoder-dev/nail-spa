import Foundation
import Observation

/// Owner mode's navigation state: the selected tab, the calendar's month and
/// its pushed days. One object, so a link or push tap (`OwnerDestination`,
/// from S4.3's Router) and the screens' own taps move the same state.
@MainActor
@Observable
final class OwnerNavigation {
    var tab: OwnerTab = .today
    /// Studio dates pushed on the Calendar tab (DayDetailView).
    var calendarPath: [String] = []
    /// "YYYY-MM" the grid shows; nil until the server's today is known.
    var calendarMonth: String?

    func open(_ destination: OwnerDestination) {
        switch destination {
        case .today:
            tab = .today
        case .calendar(let date):
            tab = .calendar
            if let date {
                calendarMonth = StudioDates.month(of: date)
                calendarPath = [date]
            } else {
                calendarPath = []
            }
        }
    }
}
