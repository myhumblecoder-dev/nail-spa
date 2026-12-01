import Foundation

/// One square of the day grid.
struct DayCell: Equatable, Hashable {
    enum Kind: Equatable, Hashable {
        /// Never bookable (ADR 0007); shown dimmed and labelled.
        case today
        case bookable
        case closed
        case taken
        /// Before today or beyond the booking window, or a state this build
        /// does not know: shown faint, not selectable, no reason.
        case unavailable
    }

    let date: String
    let day: Int
    let kind: Kind
}

/// A month page of the day grid: Monday-first weeks of seven, `nil` for the
/// blanks before the 1st and after the last day.
struct CalendarMonth: Equatable, Identifiable {
    let id: String
    let title: String
    let weeks: [[DayCell?]]
}

/// A Gregorian calendar pinned to the studio's zone from `/studio`, never the
/// phone's (AGENTS.md › Studio time). Studio dates are "YYYY-MM-DD" strings;
/// this turns them into weekdays and month pages and back, and does no
/// availability maths: which days are open is the server's answer.
struct StudioCalendar {
    let calendar: Calendar

    /// The studio's own zone. Falls back to the studio default rather than
    /// failing: a date string's weekday is the same in every zone, so a bad
    /// zone can't show a wrong day, only an unlabelled one.
    init(timeZone identifier: String) {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: identifier)
            ?? TimeZone(identifier: "America/Los_Angeles")
            ?? TimeZone(secondsFromGMT: 0)!
        calendar.locale = Locale(identifier: "en_US_POSIX")
        // Monday first, like the ux mock-up (ux-design §4.4).
        calendar.firstWeekday = 2
        self.calendar = calendar
    }

    /// Midnight at the start of that studio date, or nil if it isn't one.
    func date(from string: String) -> Date? {
        let parts = string.split(separator: "-")
        guard parts.count == 3, parts[0].count == 4, parts[1].count == 2, parts[2].count == 2,
              let year = Int(parts[0]), let month = Int(parts[1]), let day = Int(parts[2]) else { return nil }
        let components = DateComponents(year: year, month: month, day: day)
        guard components.isValidDate(in: calendar), let date = calendar.date(from: components) else { return nil }
        return date
    }

    func string(from date: Date) -> String {
        let c = calendar.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0)
    }

    /// Calendar days, not 24-hour steps, so a DST change can't skip or repeat a date.
    func adding(days: Int, to date: String) -> String {
        guard let start = self.date(from: date),
              let moved = calendar.date(byAdding: .day, value: days, to: start) else { return date }
        return string(from: moved)
    }

    /// The server lists tomorrow → window end, so its today is the day before
    /// the first date. Taken from there, not the phone's clock (or the dev
    /// clock would disagree with the grid).
    func today(before days: [DayAvailability]) -> String? {
        guard let first = days.first?.date, date(from: first) != nil else { return nil }
        return adding(days: -1, to: first)
    }

    /// Month pages from today's month to the last listed date's month.
    func months(for days: [DayAvailability]) -> [CalendarMonth] {
        guard let today = today(before: days), let last = days.last?.date,
              let todayDate = date(from: today), let lastDate = date(from: last),
              var month = calendar.date(from: calendar.dateComponents([.year, .month], from: todayDate))
        else { return [] }

        let states = Dictionary(days.map { ($0.date, $0.state) }, uniquingKeysWith: { _, new in new })
        let titleFormatter = DateFormatter()
        titleFormatter.calendar = calendar
        titleFormatter.timeZone = calendar.timeZone
        titleFormatter.locale = calendar.locale
        titleFormatter.dateFormat = "MMMM yyyy"

        var pages: [CalendarMonth] = []
        while month <= lastDate {
            let range = calendar.range(of: .day, in: .month, for: month) ?? 1..<29
            // Blanks before the 1st: 0 for a Monday, 6 for a Sunday.
            let leading = (calendar.component(.weekday, from: month) - calendar.firstWeekday + 7) % 7
            var cells: [DayCell?] = Array(repeating: nil, count: leading)
            for day in range {
                guard let date = calendar.date(byAdding: .day, value: day - 1, to: month) else { continue }
                let key = string(from: date)
                cells.append(DayCell(date: key, day: day, kind: kind(for: key, today: today, state: states[key])))
            }
            while cells.count % 7 != 0 { cells.append(nil) }
            let weeks = stride(from: 0, to: cells.count, by: 7).map { Array(cells[$0..<$0 + 7]) }
            pages.append(CalendarMonth(id: String(string(from: month).prefix(7)), title: titleFormatter.string(from: month), weeks: weeks))
            guard let next = calendar.date(byAdding: .month, value: 1, to: month) else { break }
            month = next
        }
        return pages
    }

    private func kind(for date: String, today: String, state: DayState?) -> DayCell.Kind {
        if date == today { return .today }
        switch state {
        case .bookable: return .bookable
        case .closed: return .closed
        case .taken: return .taken
        case .unknown, nil: return .unavailable
        }
    }
}
