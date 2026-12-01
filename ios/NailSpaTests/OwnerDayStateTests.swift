import XCTest
@testable import NailSpa

/// Owner Today and Calendar (epics S9.6): which actions a visit offers, what
/// its row says, how a day can be closed, and the date maths behind the grid.
/// The server decides every transition (ADR 0083); these only decide which
/// buttons are worth showing.
final class OwnerDayStateTests: XCTestCase {
    private let today = "2026-12-01"

    private func booking(
        date: String = "2026-12-01",
        status: BookingStatus = .booked,
        paidAt: String? = nil,
        startMinute: Int = 630,
        priceCents: Int = 4500
    ) -> OwnerBooking {
        OwnerBooking(
            id: "bk_1", clientId: "persona_l1", clientName: "Kara Lee", date: date,
            startMinute: startMinute, serviceName: "Gel manicure", durationMinutes: 60,
            priceCents: priceCents, status: status, paidAt: paidAt
        )
    }

    // MARK: - Actions by status (ADR 0083)

    func testAFutureBookedVisitCanOnlyBeCancelled() {
        XCTAssertEqual(OwnerDayState.actions(for: booking(date: "2026-12-04"), today: today), [.cancel])
    }

    /// Today: every outcome is offered; the server refuses complete/no-show
    /// before the start time with its own message, since only it knows the minute.
    func testABookedVisitTodayOffersEveryOutcome() {
        XCTAssertEqual(
            OwnerDayState.actions(for: booking(date: today), today: today),
            [.complete, .noShow, .paid, .cancel]
        )
    }

    /// Past and unmarked: completed or missed, never cancelled.
    func testAPastBookedVisitIsCompletedOrMissedNotCancelled() {
        XCTAssertEqual(
            OwnerDayState.actions(for: booking(date: "2026-11-30"), today: today),
            [.complete, .noShow, .paid]
        )
    }

    func testACompletedUnpaidVisitCanBeMarkedPaid() {
        XCTAssertEqual(OwnerDayState.actions(for: booking(date: "2026-11-24", status: .completed), today: today), [.paid])
    }

    func testAPaidVisitCanBeMarkedUnpaid() {
        let paid = booking(date: "2026-11-24", status: .completed, paidAt: "2026-11-24T16:00:00.000Z")
        XCTAssertEqual(OwnerDayState.actions(for: paid, today: today), [.unpaid])
    }

    /// Payment is its own axis: a paid visit keeps its status actions and
    /// offers Mark unpaid where an unpaid one offers Mark paid.
    func testAPaidBookedVisitTodayKeepsItsOutcomesAndOffersUnpaid() {
        let paid = booking(date: today, paidAt: "2026-12-01T15:00:00.000Z")
        XCTAssertEqual(OwnerDayState.actions(for: paid, today: today), [.complete, .noShow, .unpaid, .cancel])
    }

    func testAPaidNoShowCanStillBeUndone() {
        let paid = booking(date: "2026-11-30", status: .noShow, paidAt: "2026-11-30T15:00:00.000Z")
        XCTAssertEqual(OwnerDayState.actions(for: paid, today: today), [.complete, .unpaid])
    }

    func testAPaidCancelledVisitCanOnlyBeMarkedUnpaid() {
        let paid = booking(date: "2026-11-30", status: .cancelled, paidAt: "2026-11-30T15:00:00.000Z")
        XCTAssertEqual(OwnerDayState.actions(for: paid, today: today), [.unpaid])
    }

    /// The one undo (ADR 0083): `complete` on a no-show.
    func testANoShowCanBeUndoneByCompleting() {
        let missed = booking(date: "2026-11-30", status: .noShow)
        XCTAssertEqual(OwnerDayState.actions(for: missed, today: today), [.complete])
        XCTAssertEqual(OwnerDayState.title(.complete, for: missed), "Undo no-show")
    }

    func testACancelledOrUnknownVisitOffersNothing() {
        XCTAssertEqual(OwnerDayState.actions(for: booking(status: .cancelled), today: today), [])
        XCTAssertEqual(OwnerDayState.actions(for: booking(status: .unknown), today: today), [])
    }

    func testActionTitles() {
        let b = booking()
        XCTAssertEqual(OwnerDayState.title(.complete, for: b), "Mark completed")
        XCTAssertEqual(OwnerDayState.title(.noShow, for: b), "No-show")
        XCTAssertEqual(OwnerDayState.title(.paid, for: b), "Mark paid")
        XCTAssertEqual(OwnerDayState.title(.unpaid, for: b), "Mark unpaid")
        XCTAssertEqual(OwnerDayState.title(.cancel, for: b), "Cancel visit")
    }

    // MARK: - Labels (status always in words, ux §2.1)

    func testStatusLabels() {
        XCTAssertEqual(OwnerDayState.statusLabel(booking(status: .booked)), "Booked")
        XCTAssertEqual(OwnerDayState.statusLabel(booking(status: .completed)), "Completed")
        XCTAssertEqual(OwnerDayState.statusLabel(booking(status: .noShow)), "No-show")
        XCTAssertEqual(OwnerDayState.statusLabel(booking(status: .cancelled)), "Cancelled")
    }

    func testPaymentLabelOnlyOnceAVisitIsOwed() {
        XCTAssertEqual(OwnerDayState.paymentLabel(booking(status: .completed, paidAt: "2026-12-01T16:00:00.000Z"), today: today), "Paid")
        XCTAssertEqual(OwnerDayState.paymentLabel(booking(date: "2026-11-24", status: .completed), today: today), "Unpaid")
        XCTAssertEqual(OwnerDayState.paymentLabel(booking(date: "2026-11-30", status: .booked), today: today), "Unpaid")
        XCTAssertNil(OwnerDayState.paymentLabel(booking(date: "2026-12-04", status: .booked), today: today))
        XCTAssertNil(OwnerDayState.paymentLabel(booking(date: "2026-11-30", status: .noShow), today: today))
    }

    /// The slice's check (epics S9.6): "Kara Lee · 10:30am · Gel manicure · $45".
    func testSummaryLine() {
        XCTAssertEqual(OwnerDayState.summary(booking()), "Kara Lee · 10:30am · Gel manicure · $45")
        XCTAssertEqual(OwnerDayState.summary(booking(startMinute: 780, priceCents: 5550)), "Kara Lee · 1:00pm · Gel manicure · $55.50")
    }

    func testSpokenSummary() {
        XCTAssertEqual(
            OwnerDayState.spokenSummary(booking(date: "2026-12-04"), today: today),
            "Kara Lee, Friday 4 December at 10:30 AM, Gel manicure, 45 dollars, Booked"
        )
    }

    // MARK: - Closing a day

    func testAnOpenEmptyFutureDayCanBeClosed() {
        XCTAssertEqual(OwnerDayState.closing(OwnerDay(date: "2026-12-05", closed: false), today: today), .canClose)
        XCTAssertEqual(OwnerDayState.closing(OwnerDay(date: today, closed: false), today: today), .canClose)
    }

    func testAClosedDayCanBeReopened() {
        XCTAssertEqual(OwnerDayState.closing(OwnerDay(date: "2026-12-05", closed: true, closedNote: "Away"), today: today), .canReopen)
    }

    func testADayHeldByABookedVisitSaysCancelFirst() {
        let day = OwnerDay(date: "2026-12-04", closed: false, booking: booking(date: "2026-12-04"))
        XCTAssertEqual(OwnerDayState.closing(day, today: today), .blocked("Cancel the booking first to close this day."))
    }

    /// A completed visit doesn't stop her closing the rest of today (ADR 0083).
    func testACompletedVisitDoesNotBlockClosing() {
        let day = OwnerDay(date: today, closed: false, booking: booking(status: .completed))
        XCTAssertEqual(OwnerDayState.closing(day, today: today), .canClose)
    }

    func testPastDaysOfferNoClosing() {
        XCTAssertEqual(OwnerDayState.closing(OwnerDay(date: "2026-11-30", closed: false), today: today), .none)
        XCTAssertEqual(OwnerDayState.closing(OwnerDay(date: "2026-11-30", closed: true), today: today), .none)
    }

    // MARK: - Studio dates and the month grid

    func testFormatting() {
        XCTAssertEqual(OwnerFormat.time(600), "10:00am")
        XCTAssertEqual(OwnerFormat.time(0), "12:00am")
        XCTAssertEqual(OwnerFormat.time(720), "12:00pm")
        XCTAssertEqual(OwnerFormat.spokenTime(630), "10:30 AM")
        XCTAssertEqual(OwnerFormat.price(cents: 4500), "$45")
        XCTAssertEqual(OwnerFormat.price(cents: 4505), "$45.05")
        XCTAssertEqual(OwnerFormat.spokenPrice(cents: 5550), "55 dollars 50 cents")
        XCTAssertEqual(OwnerFormat.date("2026-12-04"), "Fri 4 Dec")
        XCTAssertEqual(OwnerFormat.spokenDate("2026-12-04"), "Friday 4 December")
        XCTAssertEqual(OwnerFormat.monthTitle("2026-12"), "December 2026")
        XCTAssertEqual(OwnerFormat.date("not-a-date"), "not-a-date")
    }

    func testDateArithmeticCrossesMonthsYearsAndDST() {
        XCTAssertEqual(StudioDates.adding(days: 3, to: "2026-12-30"), "2027-01-02")
        XCTAssertEqual(StudioDates.adding(days: -1, to: "2027-03-01"), "2027-02-28")
        XCTAssertEqual(StudioDates.adding(days: 1, to: "2026-03-08"), "2026-03-09")
        XCTAssertEqual(StudioDates.addingMonths(1, to: "2026-12"), "2027-01")
        XCTAssertEqual(StudioDates.addingMonths(-1, to: "2026-01"), "2025-12")
        XCTAssertEqual(StudioDates.month(of: "2026-12-04"), "2026-12")
        let february = StudioDates.monthRange("2027-02")
        XCTAssertEqual([february.first, february.last], ["2027-02-01", "2027-02-28"])
    }

    /// December 2026 starts on a Tuesday: one blank before it, Monday first.
    func testMonthGridIsMondayFirstWithBlanks() {
        let weeks = StudioDates.weeks(of: "2026-12")
        XCTAssertEqual(weeks.count, 5)
        XCTAssertTrue(weeks.allSatisfy { $0.count == 7 })
        XCTAssertEqual(weeks[0][0], nil)
        XCTAssertEqual(weeks[0][1], "2026-12-01")
        XCTAssertEqual(weeks[4][3], "2026-12-31")
        XCTAssertEqual(weeks[4][4], nil)
        XCTAssertEqual(weeks.flatMap { $0 }.compactMap { $0 }.count, 31)
    }

    func testDatesInARange() {
        XCTAssertEqual(StudioDates.dates(from: "2026-12-30", through: "2027-01-02"), ["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"])
        XCTAssertEqual(StudioDates.dates(from: "2026-12-05", through: "2026-12-04"), [])
    }

    // MARK: - Closing a range: repeated PUTs, stop at the first held day

    func testClosingARangeClosesEveryDay() async {
        var put: [String] = []
        let result = await RangeCloser.close(dates: ["2026-12-05", "2026-12-06"]) { put.append($0) }
        XCTAssertEqual(put, ["2026-12-05", "2026-12-06"])
        XCTAssertEqual(result.closed, ["2026-12-05", "2026-12-06"])
        XCTAssertNil(result.stoppedAt)
        XCTAssertEqual(result.message, "Closed Sat 5 Dec – Sun 6 Dec.")
    }

    func testClosingARangeStopsAtTheFirstHeldDay() async {
        var put: [String] = []
        let refusal = APIError.server(status: 409, code: "day_has_booking", message: "Someone is booked that day. Cancel their visit first, then close the day.")
        let result = await RangeCloser.close(dates: ["2026-12-03", "2026-12-04", "2026-12-05"]) { date in
            put.append(date)
            if date == "2026-12-04" { throw refusal }
        }
        XCTAssertEqual(put, ["2026-12-03", "2026-12-04"])
        XCTAssertEqual(result.closed, ["2026-12-03"])
        XCTAssertEqual(result.stoppedAt, "2026-12-04")
        XCTAssertEqual(
            result.message,
            "Closed Thu 3 Dec. Stopped at Fri 4 Dec: Someone is booked that day. Cancel their visit first, then close the day."
        )
    }

    /// A day already off keeps its note: re-closing would replace it with none.
    func testClosingARangeSkipsDaysAlreadyClosed() async {
        var put: [String] = []
        let result = await RangeCloser.close(
            dates: ["2026-12-05", "2026-12-06", "2026-12-07"], alreadyClosed: ["2026-12-06"]
        ) { put.append($0) }
        XCTAssertEqual(put, ["2026-12-05", "2026-12-07"])
        XCTAssertEqual(result.closed, ["2026-12-05", "2026-12-07"])
        XCTAssertEqual(result.message, "Closed Sat 5 Dec – Mon 7 Dec. 1 day was already closed and keeps its note.")
    }

    func testClosingARangeThatIsAllClosedAlreadyChangesNothing() async {
        var put: [String] = []
        let result = await RangeCloser.close(dates: ["2026-12-06"], alreadyClosed: ["2026-12-06"]) { put.append($0) }
        XCTAssertEqual(put, [])
        XCTAssertEqual(result.message, "Those days are already closed.")
    }

    // MARK: - The range picker's dates (studio dates <-> the picker's Date)

    /// The picker shows a day in the phone's zone. Whatever that zone, the
    /// day it shows is the studio date it stands for, and reads back as it.
    func testPickerDatesRoundTripInEveryZone() {
        for id in ["Asia/Tokyo", "America/Los_Angeles", "Pacific/Kiritimati", "Pacific/Pago_Pago", "GMT"] {
            let zone = TimeZone(identifier: id)!
            var calendar = Calendar(identifier: .gregorian)
            calendar.timeZone = zone
            for date in ["2026-12-04", "2026-03-08", "2026-11-01", "2027-01-01"] {
                guard let picked = PickerDates.date(for: date, in: zone) else { return XCTFail("\(id) \(date)") }
                let shown = calendar.dateComponents([.year, .month, .day], from: picked)
                XCTAssertEqual(String(format: "%04d-%02d-%02d", shown.year!, shown.month!, shown.day!), date, "\(id) shows")
                XCTAssertEqual(PickerDates.string(from: picked, in: zone), date, "\(id) reads back")
            }
        }
    }

    func testClosingARangeThatFailsAtOnceSaysNothingClosed() async {
        let result = await RangeCloser.close(dates: ["2026-12-04"]) { _ in throw APIError.badStatus(502) }
        XCTAssertEqual(result.closed, [])
        XCTAssertEqual(result.message, "Nothing closed. Stopped at Fri 4 Dec: Something went wrong on our side. Please try again.")
    }

    // MARK: - Routes (ux §4.10)

    func testOwnerDestinations() {
        XCTAssertEqual(OwnerDestination(path: "/owner/today"), .today)
        XCTAssertEqual(OwnerDestination(path: "/owner/calendar"), .calendar(date: nil))
        XCTAssertEqual(OwnerDestination(path: "/owner/calendar/2026-12-04"), .calendar(date: "2026-12-04"))
        XCTAssertNil(OwnerDestination(path: "/owner/calendar/2026-13-40"))
        XCTAssertNil(OwnerDestination(path: "/visit"))
    }
}

/// Opening a destination selects its tab and, for a date, pushes that day.
@MainActor
final class OwnerNavigationTests: XCTestCase {
    func testOpeningADayShowsCalendarWithThatDay() {
        let nav = OwnerNavigation()
        nav.open(.calendar(date: "2026-12-04"))
        XCTAssertEqual(nav.tab, .calendar)
        XCTAssertEqual(nav.calendarPath, ["2026-12-04"])
        XCTAssertEqual(nav.calendarMonth, "2026-12")
    }

    func testOpeningTodayOrTheCalendarRootPopsToIt() {
        let nav = OwnerNavigation()
        nav.open(.calendar(date: "2026-12-04"))
        nav.open(.calendar(date: nil))
        XCTAssertEqual(nav.calendarPath, [])
        nav.open(.today)
        XCTAssertEqual(nav.tab, .today)
    }
}
