import XCTest
@testable import NailSpa

/// The Remove client sheet (ux-design §4.7, ADR 0110): every consequence in
/// words before Yoyo commits. No phone: the block is the Apple sign-in and
/// the email, and the removed person's record is the neutral screen.
final class RemoveSheetCopyTests: XCTestCase {
    private func detail(
        name: String = "Jamie Ortiz",
        depth: Int = 2,
        joinedVia: String = "INVITE",
        invitedBy: String? = #"{"id":"persona_l1","name":"Kara Lee"}"#,
        nextVisit: String? = #"{"id":"bk1","date":"2026-12-04","startMinute":630,"serviceName":"Gel manicure"}"#,
        invitees: String = "[]"
    ) throws -> ClientDetail {
        let json = """
        {"id":"c1","name":"\(name)","status":"ACTIVE","levelLabel":null,"depth":\(depth),"joinedVia":"\(joinedVia)",
         "memberSince":"2026-09-01T10:00:00.000Z","removedAt":null,"lastVisit":null,"nextVisit":\(nextVisit ?? "null"),
         "noShowCount":0,"bookingPaused":false,"pauseClearedAt":null,"invitedBy":\(invitedBy ?? "null"),
         "invitees":\(invitees),"notes":[],"history":[],"vouchers":null}
        """
        return try JSONDecoder.api.decode(ClientDetail.self, from: Data(json.utf8))
    }

    private let owner = "persona_owner"

    func testTheSheetFromTheDesign() throws {
        let invitees = """
        [{"id":"a","name":"Ana Ruiz","status":"ACTIVE","depth":3,"joinedVia":"INVITE"},
         {"id":"b","name":"Bea Moss","status":"ACTIVE","depth":3,"joinedVia":"INVITE"}]
        """
        let copy = RemoveSheetCopy(client: try detail(invitees: invitees), ownerId: owner)
        XCTAssertEqual(copy.title, "Remove Jamie Ortiz?")
        XCTAssertEqual(copy.lines, [
            "Their visit on Fri 4 Dec will be cancelled.",
            "The app will show them a short, neutral note.",
            "Their Apple sign-in and email are blocked for good — even if they delete their account.",
            "Kara Lee (who invited them) isn't affected.",
            "2 people Jamie invited stay as clients.",
        ])
        XCTAssertEqual(RemoveSheetCopy.confirm, "Remove and block")
        XCTAssertEqual(RemoveSheetCopy.keep, "Keep client")
    }

    /// ADR 0110: nothing about a phone or a text, anywhere on the sheet.
    func testNoPhoneAndNoText() throws {
        let copy = RemoveSheetCopy(client: try detail(), ownerId: owner)
        for line in [copy.title] + copy.lines {
            XCTAssertFalse(line.localizedCaseInsensitiveContains("phone"), line)
            XCTAssertFalse(line.localizedCaseInsensitiveContains("text"), line)
            XCTAssertFalse(line.localizedCaseInsensitiveContains("number"), line)
        }
    }

    func testNoVisitBookedSaysNothingAboutCancelling() throws {
        let copy = RemoveSheetCopy(client: try detail(nextVisit: nil), ownerId: owner)
        XCTAssertFalse(copy.lines.contains { $0.contains("cancelled") })
        XCTAssertEqual(copy.lines.first, "The app will show them a short, neutral note.")
    }

    /// Yoyo invited every level-1 friend herself: no line about her.
    func testALevelOneFriendHasNoInviterLine() throws {
        let copy = RemoveSheetCopy(
            client: try detail(depth: 1, invitedBy: #"{"id":"persona_owner","name":"Yoyo"}"#), ownerId: owner
        )
        XCTAssertFalse(copy.lines.contains { $0.contains("isn't affected") })
    }

    func testARequesterNamesWhoConfirmedThem() throws {
        let copy = RemoveSheetCopy(client: try detail(joinedVia: "REQUEST"), ownerId: owner)
        XCTAssertTrue(copy.lines.contains("Kara Lee (who confirmed them) isn't affected."), "\(copy.lines)")
    }

    /// A deleted inviter has nothing left to affect.
    func testAnInviterWhoLeftHasNoLine() throws {
        let copy = RemoveSheetCopy(client: try detail(invitedBy: #"{"id":"gone","name":"Former client"}"#), ownerId: owner)
        XCTAssertFalse(copy.lines.contains { $0.contains("isn't affected") })
        let none = RemoveSheetCopy(client: try detail(invitedBy: nil), ownerId: owner)
        XCTAssertFalse(none.lines.contains { $0.contains("isn't affected") })
    }

    /// Only the people still clients stay as clients; one reads in the singular.
    func testInviteesCountOnlyActiveClients() throws {
        let invitees = """
        [{"id":"a","name":"Ana Ruiz","status":"ACTIVE","depth":3,"joinedVia":"INVITE"},
         {"id":"b","name":"Rae","status":"REMOVED","depth":3,"joinedVia":"INVITE"},
         {"id":"c","name":"Former client","status":"DELETED","depth":3,"joinedVia":"INVITE"}]
        """
        let copy = RemoveSheetCopy(client: try detail(invitees: invitees), ownerId: owner)
        XCTAssertEqual(copy.lines.last, "1 person Jamie invited stays a client.")

        let nobody = RemoveSheetCopy(client: try detail(invitees: "[]"), ownerId: owner)
        XCTAssertFalse(nobody.lines.contains { $0.contains("invited stay") })
    }
}
