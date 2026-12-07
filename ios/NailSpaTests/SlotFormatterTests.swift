import XCTest
@testable import NailSpa

/// Studio dates and minutes as the client reads them (ux-design §2.4, §7).
/// The server sends "YYYY-MM-DD" and minutes after midnight; the app only
/// formats them, never converts them through the phone's own zone.
final class SlotFormatterTests: XCTestCase {
    private let calendar = StudioCalendar(timeZone: "America/Los_Angeles")

    func testTimesAreTwelveHourLowercase() {
        XCTAssertEqual(SlotFormatter.time(660), "11:00am")
        XCTAssertEqual(SlotFormatter.time(540), "9:00am")
        XCTAssertEqual(SlotFormatter.time(630), "10:30am")
        XCTAssertEqual(SlotFormatter.time(720), "12:00pm")
        XCTAssertEqual(SlotFormatter.time(780), "1:00pm")
        XCTAssertEqual(SlotFormatter.time(0), "12:00am")
        XCTAssertEqual(SlotFormatter.time(845), "2:05pm")
    }

    /// VoiceOver reads "10:30 AM", not "ten thirty am" run together (ux §7).
    func testSpokenTime() {
        XCTAssertEqual(SlotFormatter.spokenTime(630), "10:30 AM")
        XCTAssertEqual(SlotFormatter.spokenTime(780), "1:00 PM")
    }

    func testDatesAreShortWeekdayDayMonth() {
        XCTAssertEqual(SlotFormatter.date("2025-12-04", in: calendar), "Thu 4 Dec")
        XCTAssertEqual(SlotFormatter.date("2027-01-01", in: calendar), "Fri 1 Jan")
    }

    /// The weekday is the studio date's own, whatever zone the phone is in:
    /// a phone in Tokyo must not see Fri for Thursday's visit.
    func testDateDoesNotDependOnThePhonesZone() {
        let tokyo = StudioCalendar(timeZone: "Asia/Tokyo")
        let honolulu = StudioCalendar(timeZone: "Pacific/Honolulu")
        XCTAssertEqual(SlotFormatter.date("2025-12-04", in: tokyo), "Thu 4 Dec")
        XCTAssertEqual(SlotFormatter.date("2025-12-04", in: honolulu), "Thu 4 Dec")
    }

    func testSpokenDate() {
        XCTAssertEqual(SlotFormatter.spokenDate("2025-12-04", in: calendar), "Thursday 4 December")
    }

    func testANonDateIsShownAsGiven() {
        XCTAssertEqual(SlotFormatter.date("soon", in: calendar), "soon")
    }

    func testPrices() {
        XCTAssertEqual(SlotFormatter.price(cents: 4500), "$45")
        XCTAssertEqual(SlotFormatter.price(cents: 4550), "$45.50")
        XCTAssertEqual(SlotFormatter.price(cents: 4505), "$45.05")
        XCTAssertEqual(SlotFormatter.spokenPrice(cents: 4500), "45 dollars")
        XCTAssertEqual(SlotFormatter.spokenPrice(cents: 4550), "45 dollars 50 cents")
    }

    func testServiceOption() {
        let gel = Service(id: "svc_gel", name: "Gel manicure", priceCents: 4500, durationMinutes: 60)
        XCTAssertEqual(SlotFormatter.serviceOption(gel), "Gel manicure — $45 · 60 min")
        XCTAssertEqual(SlotFormatter.spokenServiceOption(gel), "Gel manicure, 45 dollars, 60 minutes")
    }

    /// ux §4.4: a service that doesn't fit the chosen time says why.
    func testTooLongSuffix() {
        let fullSet = Service(id: "svc_fullset", name: "Gel full set", priceCents: 7500, durationMinutes: 90)
        XCTAssertEqual(
            SlotFormatter.serviceOption(fullSet, tooLongFor: 780),
            "Gel full set — $75 · 90 min (too long for 1:00pm)"
        )
    }

    func testBookedMessage() {
        XCTAssertEqual(
            SlotFormatter.bookedMessage(date: "2025-12-04", startMinute: 630, in: calendar),
            "You're booked! See you Thu 4 Dec at 10:30am."
        )
    }

    /// ux §7: the appointment card reads as one sentence.
    func testAppointmentSpokenLabel() {
        let booking = Booking(
            id: "bk", date: "2025-12-04", startMinute: 630, serviceName: "Gel manicure",
            durationMinutes: 60, priceCents: 4500, status: .booked, paid: false, canPay: false, canChange: true
        )
        XCTAssertEqual(
            SlotFormatter.appointmentLabel(booking, in: calendar),
            "Your next visit: Thursday 4 December at 10:30 AM, Gel manicure, 45 dollars"
        )
    }
}
