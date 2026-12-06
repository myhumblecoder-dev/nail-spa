import XCTest
@testable import NailSpa

/// How Client detail names where a member came from (ux-design §3.4, §4.6,
/// ADR 0070), from the detail's own facts: depth, how they joined, and who
/// invited or confirmed them. The detail's `invitedBy` already reads "Former
/// client" for a deleted member, so a deleted confirmer is still named
/// (issue #139), the same as a deleted inviter.
final class ClientLevelLabelTests: XCTestCase {
    private func label(depth: Int?, via: JoinedVia?, by: String?, server: String? = nil) -> String? {
        ClientLevelLabel.label(depth: depth, joinedVia: via, invitedByName: by, serverLabel: server)
    }

    func testALevelOneFriendIsFriend() {
        XCTAssertEqual(label(depth: 1, via: .invite, by: "Yoyo"), "Friend")
    }

    func testALevelTwoFriendNamesTheirInviter() {
        XCTAssertEqual(label(depth: 2, via: .invite, by: "Kara Lee"), "Friend of Kara Lee")
    }

    func testAnInviterWhoLeftIsAFormerClient() {
        XCTAssertEqual(label(depth: 2, via: .invite, by: "Former client"), "Friend of Former client")
        XCTAssertEqual(label(depth: 2, via: .invite, by: nil), "Friend of Former client")
    }

    func testAnApprovedRequesterIsViaRequestConfirmedByTheirMember() {
        XCTAssertEqual(label(depth: 2, via: .request, by: "Kara Lee"), "via request (confirmed by Kara Lee)")
    }

    /// Issue #139: the server's label dropped the name once the confirmer
    /// deleted their account; the detail still says who it was.
    func testAConfirmerWhoDeletedTheirAccountIsStillNamed() {
        XCTAssertEqual(
            label(depth: 2, via: .request, by: "Former client", server: "via request"),
            "via request (confirmed by Former client)"
        )
    }

    func testARequesterApprovedWithNoYesIsJustViaRequest() {
        XCTAssertEqual(label(depth: 2, via: .request, by: nil), "via request")
    }

    func testTheOwnerIsOwner() {
        XCTAssertEqual(label(depth: 0, via: .ownerBootstrap, by: nil), "Owner")
    }

    /// A way of joining this build doesn't know: the server's own words.
    func testAnythingElseKeepsTheServersLabel() {
        XCTAssertEqual(label(depth: 3, via: .unknown, by: "Kara Lee", server: "Something new"), "Something new")
        XCTAssertNil(label(depth: nil, via: nil, by: nil))
    }

    /// The real detail JSON for #139's case: `invitedBy` is the tombstone,
    /// the server's label has lost the name.
    func testTheDetailOfARequesterWhoseConfirmerLeft() throws {
        let json = """
        {"client":{"id":"c1","name":"Jamie Ortiz","status":"ACTIVE","levelLabel":"via request","depth":2,
          "joinedVia":"REQUEST","memberSince":"2026-11-01T10:00:00.000Z","removedAt":null,"lastVisit":null,
          "nextVisit":null,"noShowCount":0,"bookingPaused":false,"pauseClearedAt":null,
          "invitedBy":{"id":"gone","name":"Former client"},"invitees":[],"notes":[],"history":[],"vouchers":[]}}
        """
        let detail = try JSONDecoder.api.decode(ClientDetailReply.self, from: Data(json.utf8)).client
        XCTAssertEqual(ClientLevelLabel.label(detail), "via request (confirmed by Former client)")
    }
}
