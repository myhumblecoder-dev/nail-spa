import Foundation

/// Calendar maths on studio dates ("YYYY-MM-DD") and months ("YYYY-MM").
///
/// The strings are already studio-local (AGENTS.md › Studio time), so this
/// never converts an instant: it only counts calendar days. That is the same
/// in every zone, so the calendar is pinned to GMT, where no DST change can
/// skip or repeat a day, and never `.current`, whose zone could move a date
/// across midnight. "Today" always comes from the server (`OwnerToday.date`),
/// so the dev clock and the screens agree.
enum StudioDates {
    static let calendar: Calendar = {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(secondsFromGMT: 0)!
        calendar.locale = Locale(identifier: "en_US_POSIX")
        // Monday first, like the client's day grid (ux-design §4.4).
        calendar.firstWeekday = 2
        return calendar
    }()

    static func date(from string: String) -> Date? {
        let parts = string.split(separator: "-", omittingEmptySubsequences: false)
        guard parts.count == 3, parts[0].count == 4, parts[1].count == 2, parts[2].count == 2,
              let year = Int(parts[0]), let month = Int(parts[1]), let day = Int(parts[2]) else { return nil }
        let components = DateComponents(year: year, month: month, day: day)
        guard components.isValidDate(in: calendar) else { return nil }
        return calendar.date(from: components)
    }

    static func string(from date: Date) -> String {
        let c = calendar.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0)
    }

    static func isDate(_ string: String) -> Bool { date(from: string) != nil }

    static func adding(days: Int, to date: String) -> String {
        guard let start = self.date(from: date),
              let moved = calendar.date(byAdding: .day, value: days, to: start) else { return date }
        return string(from: moved)
    }

    static func month(of date: String) -> String { String(date.prefix(7)) }

    static func addingMonths(_ months: Int, to month: String) -> String {
        guard let first = date(from: month + "-01"),
              let moved = calendar.date(byAdding: .month, value: months, to: first) else { return month }
        return self.month(of: string(from: moved))
    }

    /// The first and last date of a month: one calendar read covers it.
    static func monthRange(_ month: String) -> (first: String, last: String) {
        let first = month + "-01"
        let last = adding(days: -1, to: addingMonths(1, to: month) + "-01")
        return (first, last)
    }

    /// Monday-first weeks of seven; nil for the blanks around the month.
    static func weeks(of month: String) -> [[String?]] {
        let (first, last) = monthRange(month)
        guard let start = date(from: first) else { return [] }
        let leading = (calendar.component(.weekday, from: start) - calendar.firstWeekday + 7) % 7
        var cells: [String?] = Array(repeating: nil, count: leading)
        cells += dates(from: first, through: last).map(Optional.some)
        while cells.count % 7 != 0 { cells.append(nil) }
        return stride(from: 0, to: cells.count, by: 7).map { Array(cells[$0..<$0 + 7]) }
    }

    /// Every date from `from` through `through`; empty if they're out of order.
    static func dates(from: String, through: String) -> [String] {
        guard isDate(from), isDate(through), from <= through else { return [] }
        var out: [String] = []
        var day = from
        while day <= through {
            out.append(day)
            day = adding(days: 1, to: day)
        }
        return out
    }
}

/// Dates, minutes and prices as Yoyo reads them: "Fri 4 Dec", "10:30am",
/// "$45" (ux-design §2.4), and the longer forms VoiceOver speaks (ux §7).
/// Formatting only: the values are the server's.
///
/// S9.5 (PR #97) adds the client's `SlotFormatter` with the same rules; once
/// both are on develop, one of them should go.
enum OwnerFormat {
    static func time(_ minute: Int) -> String {
        let (hour, min, pm) = parts(minute)
        return String(format: "%d:%02d%@", hour, min, pm ? "pm" : "am")
    }

    /// "10:30 AM", which VoiceOver reads as a time.
    static func spokenTime(_ minute: Int) -> String {
        let (hour, min, pm) = parts(minute)
        return String(format: "%d:%02d %@", hour, min, pm ? "PM" : "AM")
    }

    private static func parts(_ minute: Int) -> (hour: Int, minute: Int, pm: Bool) {
        let m = ((minute % 1440) + 1440) % 1440
        let h24 = m / 60
        return (h24 % 12 == 0 ? 12 : h24 % 12, m % 60, h24 >= 12)
    }

    static func price(cents: Int) -> String {
        cents % 100 == 0 ? "$\(cents / 100)" : String(format: "$%d.%02d", cents / 100, cents % 100)
    }

    static func spokenPrice(cents: Int) -> String {
        cents % 100 == 0 ? "\(cents / 100) dollars" : "\(cents / 100) dollars \(cents % 100) cents"
    }

    static func date(_ date: String) -> String { format(date, "EEE d MMM") }
    static func spokenDate(_ date: String) -> String { format(date, "EEEE d MMMM") }
    static func monthTitle(_ month: String) -> String { format(month + "-01", "MMMM yyyy") }

    private static func format(_ date: String, _ pattern: String) -> String {
        guard let value = StudioDates.date(from: date) else { return date }
        let formatter = DateFormatter()
        formatter.calendar = StudioDates.calendar
        formatter.timeZone = StudioDates.calendar.timeZone
        // Fixed English: the copy around it is English (ux §2.4).
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = pattern
        return formatter.string(from: value)
    }
}
