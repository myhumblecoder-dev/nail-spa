import XCTest
@testable import NailSpa

/// What a row of People › Clients says under the name, and the note rule.
/// Wording only: the visits and the pause are the server's.
final class ClientsListTests: XCTestCase {
    private func row(last: String? = nil, next: String? = nil, paused: Bool = false) throws -> OwnerClient {
        let nextJSON = next.map { #"{"id":"bk","date":"\#($0)","startMinute":600,"serviceName":"Gel manicure"}"# } ?? "null"
        let json = """
        {"id":"c","name":"Mia Chen","status":"ACTIVE","levelLabel":"Friend","depth":1,"joinedVia":"INVITE",
         "memberSince":null,"removedAt":null,"lastVisit":\(last.map { "\"\($0)\"" } ?? "null"),"nextVisit":\(nextJSON),
         "noShowCount":\(paused ? 2 : 0),"bookingPaused":\(paused)}
        """
        return try JSONDecoder.api.decode(OwnerClient.self, from: Data(json.utf8))
    }

    func testANextVisitComesFirst() throws {
        XCTAssertEqual(ClientRowText.detail(try row(last: "2026-11-27", next: "2026-12-04")), "Next visit Fri 4 Dec")
    }

    func testElseTheLastVisit() throws {
        XCTAssertEqual(ClientRowText.detail(try row(last: "2026-11-27")), "Last visit Fri 27 Nov")
    }

    func testNoVisitsYet() throws {
        XCTAssertEqual(ClientRowText.detail(try row()), "No visits yet")
    }

    func testAPauseIsSaid() throws {
        XCTAssertEqual(ClientRowText.detail(try row(last: "2026-11-27", paused: true)), "Last visit Fri 27 Nov · Booking paused")
    }

    func testANoteIsOneToTwoThousandCharactersTrimmed() {
        XCTAssertNil(NoteDraft.body(from: "   \n "))
        XCTAssertEqual(NoteDraft.body(from: "  Allergic to acetone \n"), "Allergic to acetone")
        XCTAssertNotNil(NoteDraft.body(from: String(repeating: "a", count: 2000)))
        XCTAssertNil(NoteDraft.body(from: String(repeating: "a", count: 2001)))
    }

    func testNoShowsCountInWords() {
        XCTAssertEqual(ClientRowText.noShows(1), "1 no-show")
        XCTAssertEqual(ClientRowText.noShows(2), "2 no-shows")
    }

    func testAHistoryLineSaysWhatHappenedAndWhetherItIsPaid() {
        let visit = { (status: BookingStatus, paidAt: String?) in
            OwnerBooking(id: "b", clientId: "c", clientName: "Mia Chen", date: "2026-11-27", startMinute: 630,
                         serviceName: "Spa pedicure", durationMinutes: 60, priceCents: 5500, status: status, paidAt: paidAt)
        }
        XCTAssertEqual(ClientRowText.history(visit(.completed, nil)), "Fri 27 Nov · Spa pedicure · $55 · Completed · Unpaid")
        XCTAssertEqual(ClientRowText.history(visit(.completed, "2026-11-27T20:00:00.000Z")), "Fri 27 Nov · Spa pedicure · $55 · Completed · Paid")
        XCTAssertEqual(ClientRowText.history(visit(.noShow, nil)), "Fri 27 Nov · Spa pedicure · $55 · No-show")
        XCTAssertEqual(ClientRowText.history(visit(.cancelled, nil)), "Fri 27 Nov · Spa pedicure · $55 · Cancelled")
    }

    func testFirstName() {
        XCTAssertEqual(ClientRowText.firstName("Jamie Ortiz"), "Jamie")
        XCTAssertEqual(ClientRowText.firstName("Rae"), "Rae")
        XCTAssertEqual(ClientRowText.firstName("  "), "  ")
    }

    /// "Member since September 2026", the month in the studio's zone.
    func testMemberSinceIsTheStudioMonth() {
        let la = StudioCalendar(timeZone: "America/Los_Angeles")
        // 05:00 UTC on 1 Oct is still 30 Sep in Los Angeles.
        XCTAssertEqual(ClientRowText.memberSince("2026-10-01T05:00:00.000Z", in: la), "Member since September 2026")
        XCTAssertNil(ClientRowText.memberSince(nil, in: la))
    }
}
