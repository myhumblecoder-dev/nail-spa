import Foundation

/// Studio dates, minutes and prices as clients read them: "Thu 4 Dec",
/// "10:30am", "$45" (ux-design §2.4), and the longer forms VoiceOver speaks
/// (ux §7). Formatting only: the values are the server's, never re-derived.
enum SlotFormatter {
    /// `660 → "11:00am"`. Minutes after midnight, studio time.
    static func time(_ minute: Int) -> String {
        let (hour, min, pm) = parts(minute)
        return String(format: "%d:%02d%@", hour, min, pm ? "pm" : "am")
    }

    /// `630 → "10:30 AM"`, which VoiceOver reads as a time.
    static func spokenTime(_ minute: Int) -> String {
        let (hour, min, pm) = parts(minute)
        return String(format: "%d:%02d %@", hour, min, pm ? "PM" : "AM")
    }

    private static func parts(_ minute: Int) -> (hour: Int, minute: Int, pm: Bool) {
        let m = ((minute % 1440) + 1440) % 1440
        let h24 = m / 60
        let h12 = h24 % 12 == 0 ? 12 : h24 % 12
        return (h12, m % 60, h24 >= 12)
    }

    /// `"2026-12-04" → "Thu 4 Dec"`. A string that isn't a date is shown as given.
    static func date(_ date: String, in calendar: StudioCalendar) -> String {
        format(date, "EEE d MMM", in: calendar)
    }

    /// `"2026-12-04" → "Thursday 4 December"`.
    static func spokenDate(_ date: String, in calendar: StudioCalendar) -> String {
        format(date, "EEEE d MMMM", in: calendar)
    }

    private static func format(_ date: String, _ pattern: String, in calendar: StudioCalendar) -> String {
        guard let value = calendar.date(from: date) else { return date }
        let formatter = DateFormatter()
        formatter.calendar = calendar.calendar
        formatter.timeZone = calendar.calendar.timeZone
        // Fixed English: the copy around it is English (ux §2.4).
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = pattern
        return formatter.string(from: value)
    }

    /// `4500 → "$45"`, `4550 → "$45.50"`.
    static func price(cents: Int) -> String {
        cents % 100 == 0 ? "$\(cents / 100)" : String(format: "$%d.%02d", cents / 100, cents % 100)
    }

    static func spokenPrice(cents: Int) -> String {
        cents % 100 == 0 ? "\(cents / 100) dollars" : "\(cents / 100) dollars \(cents % 100) cents"
    }

    /// The picker row: "Gel manicure — $45 · 60 min", plus
    /// " (too long for 1:00pm)" when it doesn't fit the chosen start.
    static func serviceOption(_ service: Service, tooLongFor minute: Int? = nil) -> String {
        let base = "\(service.name) — \(price(cents: service.priceCents)) · \(service.durationMinutes) min"
        guard let minute else { return base }
        return "\(base) (too long for \(time(minute)))"
    }

    static func spokenServiceOption(_ service: Service) -> String {
        "\(service.name), \(spokenPrice(cents: service.priceCents)), \(service.durationMinutes) minutes"
    }

    static func bookedMessage(date: String, startMinute: Int, in calendar: StudioCalendar) -> String {
        "You're booked! See you \(self.date(date, in: calendar)) at \(time(startMinute))."
    }

    static func movedMessage(date: String, startMinute: Int, in calendar: StudioCalendar) -> String {
        "All set — see you \(self.date(date, in: calendar)) at \(time(startMinute))."
    }

    /// The cancel confirmation (ux-design §4.5).
    static func cancelQuestion(_ booking: Booking, in calendar: StudioCalendar) -> String {
        "Cancel your visit on \(date(booking.date, in: calendar)) at \(time(booking.startMinute))?"
    }

    /// The appointment card, read as one element (ux §7).
    static func appointmentLabel(_ booking: Booking, in calendar: StudioCalendar) -> String {
        "Your next visit: \(spokenDate(booking.date, in: calendar)) at \(spokenTime(booking.startMinute)), "
            + "\(booking.serviceName), \(spokenPrice(cents: booking.priceCents))"
    }
}
