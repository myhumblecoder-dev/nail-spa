import XCTest
@testable import NailSpa

/// Yoyo's inbox row preview (issue #161): a system line (the studio's record
/// of a notice, ADR 0110) is shown as a notice, never as "You: …", though
/// the server stores it `fromOwner`.
final class InboxPreviewTests: XCTestCase {
    private func decode(_ json: String) throws -> OwnerThreadSummary {
        try JSONDecoder.api.decode(OwnerThreadSummary.self, from: Data(json.utf8))
    }

    func testASystemLineDecodesAsSystem() throws {
        let row = try decode("""
        {"clientId":"c1","clientName":"Lee","lastMessage":"You're booked for Thu 10 Dec.","lastFromOwner":true,
         "lastSystem":true,"lastAt":"2026-12-01T15:00:00.000Z","unread":0,"canReply":true}
        """)
        XCTAssertTrue(row.lastSystem)
        XCTAssertEqual(row.preview, .notice("You're booked for Thu 10 Dec."))
    }

    /// A server from before #166 sends no `lastSystem`: missing means a
    /// line someone wrote, as before.
    func testAMissingLastSystemMeansWritten() throws {
        let row = try decode("""
        {"clientId":"c1","clientName":"Lee","lastMessage":"See you then","lastFromOwner":true,
         "lastAt":"2026-12-01T15:00:00.000Z","unread":0,"canReply":true}
        """)
        XCTAssertFalse(row.lastSystem)
        XCTAssertEqual(row.preview, .mine("See you then"))
    }

    func testAClientsLineIsTheirs() throws {
        let row = try decode("""
        {"clientId":"c1","clientName":"Lee","lastMessage":"Running late","lastFromOwner":false,
         "lastSystem":false,"lastAt":"2026-12-01T15:00:00.000Z","unread":1,"canReply":true}
        """)
        XCTAssertEqual(row.preview, .theirs("Running late"))
    }

    func testThePreviewText() {
        XCTAssertEqual(OwnerThreadSummary.Preview.mine("Hi").text, "You: Hi")
        XCTAssertEqual(OwnerThreadSummary.Preview.theirs("Hi").text, "Hi")
        XCTAssertEqual(OwnerThreadSummary.Preview.notice("Booked").text, "Booked")
        XCTAssertEqual(OwnerThreadSummary.Preview.notice("Booked").spoken, "Notice: Booked")
        XCTAssertEqual(OwnerThreadSummary.Preview.mine("Hi").spoken, "You: Hi")
    }
}
