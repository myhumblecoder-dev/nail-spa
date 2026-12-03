import XCTest
@testable import NailSpa

/// The composer sends what the server will accept: 1–2000 characters once
/// trimmed (`MessageBody` in src/lib/messages.ts). The server counts like
/// JavaScript, in UTF-16 units, so an emoji counts two.
final class MessageDraftTests: XCTestCase {
    func testTheBodyIsTrimmed() {
        XCTAssertEqual(MessageDraft.body(from: "  Can I do almond shape? \n"), "Can I do almond shape?")
    }

    func testABlankDraftCannotBeSent() {
        XCTAssertNil(MessageDraft.body(from: ""))
        XCTAssertNil(MessageDraft.body(from: "   \n\t "))
    }

    func testUpTo2000CharactersAfterTrimming() {
        XCTAssertNotNil(MessageDraft.body(from: String(repeating: "x", count: 2000)))
        XCTAssertNotNil(MessageDraft.body(from: "  " + String(repeating: "x", count: 2000) + "\n"))
        XCTAssertNil(MessageDraft.body(from: String(repeating: "x", count: 2001)))
    }

    func testCountsAsTheServerDoes() {
        XCTAssertNotNil(MessageDraft.body(from: String(repeating: "💅", count: 1000)))
        XCTAssertNil(MessageDraft.body(from: String(repeating: "💅", count: 1001)), "2002 UTF-16 units")
    }

    /// zod's `.trim()` is JavaScript's `String.prototype.trim`: WhiteSpace
    /// (incl. U+FEFF and every Zs) and LineTerminator. Foundation's
    /// `.whitespacesAndNewlines` differs at the edges (PR #115 review).
    func testTrimsExactlyWhatJavaScriptTrims() {
        XCTAssertEqual(MessageDraft.body(from: "\u{FEFF}hi\u{FEFF}"), "hi", "BOM is JS whitespace")
        XCTAssertNil(MessageDraft.body(from: "\u{FEFF}"), "only a BOM is blank to the server")
        XCTAssertEqual(MessageDraft.body(from: "\u{0085}hi"), "\u{0085}hi", "NEL is not JS whitespace")
        XCTAssertEqual(MessageDraft.body(from: "\u{0085}"), "\u{0085}", "the server would take it")
        XCTAssertEqual(MessageDraft.body(from: "\u{2028}\u{3000}\u{00A0}\u{1680}\u{202F}\u{205F}\u{200A}\u{000B}\u{000C}hi\r\n\t"), "hi")
        // Not whitespace in either: zero-width space stays.
        XCTAssertEqual(MessageDraft.body(from: "\u{200B}"), "\u{200B}")
    }

    func testTheCounterTrimsTheSameWay() {
        XCTAssertNil(MessageDraft.counter(for: String(repeating: "x", count: 1899) + "\u{FEFF}\u{FEFF}"))
    }

    func testRemainingShowsOnlyNearTheLimit() {
        XCTAssertNil(MessageDraft.counter(for: "hi"))
        XCTAssertNil(MessageDraft.counter(for: String(repeating: "x", count: 1899)))
        XCTAssertEqual(MessageDraft.counter(for: String(repeating: "x", count: 1900)), "100 left")
        XCTAssertEqual(MessageDraft.counter(for: String(repeating: "x", count: 2000)), "0 left")
        XCTAssertEqual(MessageDraft.counter(for: String(repeating: "x", count: 2003)), "3 too many")
    }

    // MARK: - Times under the bubbles

    /// Instants are shown in the studio's zone, never the phone's.
    func testMessageTimesAreStudioTime() {
        let la = StudioCalendar(timeZone: "America/Los_Angeles")
        XCTAssertEqual(MessageTime.label("2026-12-01T15:00:00.000Z", in: la), "Tue 1 Dec, 7:00am")
        XCTAssertEqual(MessageTime.label("2026-12-02T07:30:00Z", in: la), "Tue 1 Dec, 11:30pm")
        let ny = StudioCalendar(timeZone: "America/New_York")
        XCTAssertEqual(MessageTime.label("2026-12-02T07:30:00.000Z", in: ny), "Wed 2 Dec, 2:30am")
    }

    func testTheInboxShowsTheDayOnly() {
        let la = StudioCalendar(timeZone: "America/Los_Angeles")
        XCTAssertEqual(MessageTime.day("2026-12-01T15:00:00.000Z", in: la), "Tue 1 Dec")
    }

    func testATimeThatIsNotAnInstantIsLeftOut() {
        let la = StudioCalendar(timeZone: "America/Los_Angeles")
        XCTAssertEqual(MessageTime.label("yesterday", in: la), "")
        XCTAssertEqual(MessageTime.day("", in: la), "")
    }
}
