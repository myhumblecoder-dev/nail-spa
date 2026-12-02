import XCTest
@testable import NailSpa

/// What the appointment card offers (ux-design §4.5, ADR 0007, ADR 0092):
/// Change and Cancel only when the server's `canChange` says so; on the
/// visit day they are replaced by "Message Yoyo". No date maths on the phone.
final class SameDayCopyTests: XCTestCase {
    private func booking(status: BookingStatus = .booked, canChange: Bool, canPay: Bool = false) -> Booking {
        Booking(
            id: "bk", date: "2025-12-04", startMinute: 630, serviceName: "Gel manicure", durationMinutes: 60,
            priceCents: 4500, status: status, paid: false, canPay: canPay, canChange: canChange
        )
    }

    func testAChangeableVisitOffersChangeAndCancel() {
        XCTAssertEqual(VisitActions.for(booking(canChange: true), ownerName: "Yoyo"), .changeOrCancel)
    }

    /// An upcoming BOOKED visit the server won't let the client change is
    /// today's (ADR 0007): the card says why and offers a message instead.
    func testOnTheVisitDayChangeAndCancelAreReplacedByMessageYoyo() {
        XCTAssertEqual(
            VisitActions.for(booking(canChange: false), ownerName: "Yoyo"),
            .messageOwner("It's your visit day, so please message Yoyo to change it.")
        )
    }

    func testTheOwnersNameComesFromTheStudio() {
        XCTAssertEqual(
            VisitActions.for(booking(canChange: false), ownerName: "Mai"),
            .messageOwner("It's your visit day, so please message Mai to change it.")
        )
    }

    /// Once today's visit has ended the pay card takes over; nothing to change.
    func testAnEndedVisitOffersNeither() {
        XCTAssertEqual(VisitActions.for(booking(canChange: false, canPay: true), ownerName: "Yoyo"), .none)
        XCTAssertEqual(VisitActions.for(booking(status: .completed, canChange: false), ownerName: "Yoyo"), .none)
    }
}
