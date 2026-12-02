import Foundation

/// Converts between studio dates and the `Date` a SwiftUI `DatePicker`
/// works with.
///
/// A date picker shows the day its `Date` falls on in the phone's zone, and
/// doesn't reliably take a zone from the environment. So the picker's Date
/// is built in that zone, at noon so no DST change can push it onto another
/// day, and read back in the same zone. The year, month and day the picker
/// shows *are* the studio date: no instant is ever interpreted as studio time.
/// (A GMT-midnight Date showed the day before in Los Angeles.)
enum PickerDates {
    static func date(for studioDate: String, in zone: TimeZone = .current) -> Date? {
        guard let day = StudioDates.date(from: studioDate) else { return nil }
        let parts = StudioDates.calendar.dateComponents([.year, .month, .day], from: day)
        return calendar(zone).date(from: DateComponents(year: parts.year, month: parts.month, day: parts.day, hour: 12))
    }

    static func string(from date: Date, in zone: TimeZone = .current) -> String {
        let c = calendar(zone).dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0)
    }

    private static func calendar(_ zone: TimeZone) -> Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        return calendar
    }
}
