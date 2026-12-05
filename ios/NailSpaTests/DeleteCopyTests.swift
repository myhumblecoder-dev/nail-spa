import XCTest
@testable import NailSpa

/// What "Delete your account?" says (ux-design §4.8): the visit it cancels,
/// by its studio date, and for someone who can invite, that the people they
/// invited stay. The facts are the server's (`/bookings`, `me.canInvite`);
/// the phone only words them.
final class DeleteCopyTests: XCTestCase {
    private let calendar = StudioCalendar(timeZone: "America/Los_Angeles")

    private func booking(_ date: String, status: BookingStatus = .booked) -> Booking {
        Booking(
            id: "bk_\(date)", date: date, startMinute: 630, serviceName: "Gel manicure", durationMinutes: 60,
            priceCents: 4500, status: status, paid: false, canPay: false, canChange: true
        )
    }

    func testTheTitleAsks() {
        XCTAssertEqual(DeleteCopy.title, "Delete your account?")
    }

    func testAnUpcomingVisitIsNamedByItsStudioDate() {
        XCTAssertEqual(
            DeleteCopy.message(visits: .loaded([booking("2026-12-10")]), invitesOthers: false, calendar: calendar),
            "This cancels your upcoming visit (Thu 10 Dec), removes your details and messages, and signs you out. This can't be undone."
        )
    }

    /// Only a booked visit is cancelled by a deletion; a cancelled one is not
    /// "your upcoming visit".
    func testOnlyABookedVisitCounts() {
        XCTAssertEqual(
            DeleteCopy.message(
                visits: .loaded([booking("2026-12-08", status: .cancelled), booking("2026-12-10")]),
                invitesOthers: false, calendar: calendar
            ),
            "This cancels your upcoming visit (Thu 10 Dec), removes your details and messages, and signs you out. This can't be undone."
        )
    }

    func testWithNoVisitThereIsNothingToCancel() {
        XCTAssertEqual(
            DeleteCopy.message(visits: .loaded([]), invitesOthers: false, calendar: calendar),
            "This removes your details and messages, and signs you out. This can't be undone."
        )
    }

    /// The visits couldn't be loaded (offline, or a stage with no bookings
    /// to ask about): the copy says what would happen without guessing.
    func testUnknownVisitsAreDescribedWithoutADate() {
        XCTAssertEqual(
            DeleteCopy.message(visits: .unknown, invitesOthers: false, calendar: calendar),
            "This cancels any upcoming visit, removes your details and messages, and signs you out. This can't be undone."
        )
    }

    /// ux-design §4.8 step 4: a level-1 client is told their invitees stay.
    func testSomeoneWhoCanInviteIsToldTheirInviteesStay() {
        XCTAssertEqual(
            DeleteCopy.message(visits: .loaded([booking("2026-12-10")]), invitesOthers: true, calendar: calendar),
            "This cancels your upcoming visit (Thu 10 Dec), removes your details and messages, and signs you out. This can't be undone. People you invited keep their accounts."
        )
    }

    /// The owner can't delete in the app (ADR 0105): her Settings say so
    /// instead of offering a button the server would refuse.
    func testTheOwnersLine() {
        XCTAssertEqual(
            DeleteCopy.ownerCannotDelete,
            "Your account runs the studio, so it can't be deleted in the app. Contact support if you want to close it."
        )
    }

    func testTheSignedOutBanner() {
        XCTAssertEqual(DeleteCopy.deleted, "Your account has been deleted.")
    }
}
