import XCTest
@testable import NailSpa

/// The day grid (ux-design §4.4): Monday-first months from the studio's today
/// to the window end, each day carrying the server's state.
final class StudioCalendarTests: XCTestCase {
    private let calendar = StudioCalendar(timeZone: "America/Los_Angeles")

    func testParsesAndPrintsStudioDates() throws {
        let date = try XCTUnwrap(calendar.date(from: "2026-12-04"))
        XCTAssertEqual(calendar.string(from: date), "2026-12-04")
        XCTAssertNil(calendar.date(from: "2026-13-01"))
        XCTAssertNil(calendar.date(from: "4 Dec"))
    }

    func testAddingDaysCrossesMonthsAndDST() {
        XCTAssertEqual(calendar.adding(days: 1, to: "2026-12-31"), "2027-01-01")
        XCTAssertEqual(calendar.adding(days: -1, to: "2026-12-01"), "2026-11-30")
        // US DST ends 1 Nov 2026: still one calendar day.
        XCTAssertEqual(calendar.adding(days: 1, to: "2026-10-31"), "2026-11-01")
        XCTAssertEqual(calendar.adding(days: 1, to: "2026-11-01"), "2026-11-02")
    }

    func testAnUnknownZoneFallsBackRatherThanCrashing() {
        let odd = StudioCalendar(timeZone: "Not/AZone")
        XCTAssertEqual(odd.adding(days: 1, to: "2026-12-04"), "2026-12-05")
    }

    /// The server lists tomorrow → window end; today is the day before the
    /// first date, so the phone's own clock never decides it.
    func testTodayIsTheDayBeforeTheFirstListedDate() {
        let days = [DayAvailability(date: "2026-12-02", state: .taken)]
        XCTAssertEqual(calendar.today(before: days), "2026-12-01")
        XCTAssertNil(calendar.today(before: []))
    }

    func testMonthsSpanTodayToTheWindowEndMondayFirst() throws {
        // Today Tue 1 Dec 2026; window to Tue 29 Dec.
        var days: [DayAvailability] = []
        var date = "2026-12-02"
        while date <= "2026-12-29" {
            days.append(DayAvailability(date: date, state: .bookable))
            date = calendar.adding(days: 1, to: date)
        }
        days[0] = DayAvailability(date: "2026-12-02", state: .taken)
        days[4] = DayAvailability(date: "2026-12-06", state: .closed)

        let months = calendar.months(for: days)
        XCTAssertEqual(months.count, 1)
        let december = try XCTUnwrap(months.first)
        XCTAssertEqual(december.title, "December 2026")

        // 1 Dec 2026 is a Tuesday: one blank (Monday) before it.
        XCTAssertNil(december.weeks[0][0])
        XCTAssertEqual(december.weeks[0][1]?.date, "2026-12-01")
        XCTAssertTrue(december.weeks.allSatisfy { $0.count == 7 })

        let cells = december.weeks.flatMap { $0 }.compactMap { $0 }
        XCTAssertEqual(cells.count, 31)
        func kind(_ d: String) -> DayCell.Kind? { cells.first { $0.date == d }?.kind }
        XCTAssertEqual(kind("2026-12-01"), .today)
        XCTAssertEqual(kind("2026-12-02"), .taken)
        XCTAssertEqual(kind("2026-12-06"), .closed)
        XCTAssertEqual(kind("2026-12-04"), .bookable)
        XCTAssertEqual(kind("2026-12-30"), .unavailable, "beyond the window")
        XCTAssertEqual(cells.first { $0.date == "2026-12-04" }?.day, 4)
    }

    func testAWindowIntoNextMonthGivesTwoMonths() {
        let days = [
            DayAvailability(date: "2026-12-30", state: .bookable),
            DayAvailability(date: "2026-12-31", state: .bookable),
            DayAvailability(date: "2027-01-01", state: .bookable),
        ]
        let months = calendar.months(for: days)
        XCTAssertEqual(months.map(\.title), ["December 2026", "January 2027"])
        let jan = months[1].weeks.flatMap { $0 }.compactMap { $0 }
        XCTAssertEqual(jan.first { $0.date == "2027-01-01" }?.kind, .bookable)
        XCTAssertEqual(jan.first { $0.date == "2027-01-02" }?.kind, .unavailable)
        let dec = months[0].weeks.flatMap { $0 }.compactMap { $0 }
        XCTAssertEqual(dec.first { $0.date == "2026-12-28" }?.kind, .unavailable, "past")
        XCTAssertEqual(dec.first { $0.date == "2026-12-29" }?.kind, .today)
    }

    /// A state the app doesn't know yet is not bookable.
    func testAnUnknownStateIsNotBookable() {
        let days = [DayAvailability(date: "2026-12-02", state: .unknown)]
        let cells = calendar.months(for: days).flatMap(\.weeks).flatMap { $0 }.compactMap { $0 }
        XCTAssertEqual(cells.first { $0.date == "2026-12-02" }?.kind, .unavailable)
    }
}
