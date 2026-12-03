import XCTest
@testable import NailSpa

/// The member's side of a vouch (ux-design §4.3, ADR 0094): what each server
/// state shows, what a refused answer means, and the optional note's rule
/// (`parseAnswer` in src/lib/joinRequests.ts: trimmed, at most 280, blank is
/// none).
final class VouchTests: XCTestCase {
    private let priya = Confirmation(id: "conf_priya_kara", requesterName: "Priya Shah", state: .open)

    // MARK: - Copy

    /// "{Name} says you know each other." avoids guessing a pronoun.
    func testTheQuestionNamesOnlyTheRequester() {
        XCTAssertEqual(VouchCopy.question("Priya Shah"), "Priya Shah says you know each other. Is that right?")
        XCTAssertEqual(VouchCopy.title, "Quick question")
        XCTAssertEqual(VouchCopy.yes, "Yes, we know each other")
        XCTAssertEqual(VouchCopy.no, "No, or I'm not sure")
        XCTAssertEqual(VouchCopy.thanks, "Thanks — that helps Yoyo a lot.")
        XCTAssertEqual(VouchCopy.sorted, "Thanks — this one's already been sorted.")
        XCTAssertEqual(VouchCopy.footer, "Only Yoyo sees your answer")
    }

    // MARK: - What the server's state shows

    func testAnOpenAskShowsTheQuestion() {
        XCTAssertEqual(VouchPhase.loaded(priya), .open(priya))
    }

    /// Answered outranks closed on the server, so reopening the link never
    /// says what happened since (ADR 0094).
    func testAnAnsweredAskSaysSo() {
        XCTAssertEqual(VouchPhase.loaded(.init(id: "c", requesterName: "P", state: .answered)), .alreadyAnswered)
    }

    func testAClosedAskIsSorted() {
        XCTAssertEqual(VouchPhase.loaded(.init(id: "c", requesterName: "P", state: .closed)), .sorted)
    }

    /// A state this build does not know: never offer a form the server may
    /// refuse; "sorted" is true of every later state there could be.
    func testAnUnknownStateIsTreatedAsSorted() {
        XCTAssertEqual(VouchPhase.loaded(.init(id: "c", requesterName: "P", state: .unknown)), .sorted)
    }

    func testTheAnswerReplyThanks() {
        XCTAssertEqual(VouchPhase.answered(.init(id: "c", requesterName: "P", state: .answered)), .thanks)
    }

    // MARK: - Refused answers

    func testAlreadyAnsweredKeepsTheFirstAnswer() {
        let error = APIError.server(status: 409, code: "already_answered", message: nil)
        XCTAssertEqual(VouchPhase.refused(error), .alreadyAnswered)
    }

    func testClosedMeansSorted() {
        XCTAssertEqual(VouchPhase.refused(APIError.server(status: 409, code: "closed", message: nil)), .sorted)
    }

    /// A 409 this build has never heard of still means the answer can't land.
    func testAnyOther409IsSorted() {
        XCTAssertEqual(VouchPhase.refused(APIError.server(status: 409, code: "something_new", message: nil)), .sorted)
    }

    /// Anything else (offline, a 500, a 400) leaves the form up to try again;
    /// a 404 goes to the Router's "gone" banner instead.
    func testOtherFailuresAreTheFormsToShow() {
        XCTAssertNil(VouchPhase.refused(APIError.badStatus(500)))
        XCTAssertNil(VouchPhase.refused(URLError(.notConnectedToInternet)))
        XCTAssertNil(VouchPhase.refused(APIError.server(status: 400, code: "invalid_body", message: "x")))
        XCTAssertNil(VouchPhase.refused(APIError.server(status: 404, code: "not_found", message: nil)))
    }

    func testTheSendErrorShowsTheServersWordsWhenItHasThem() {
        XCTAssertEqual(
            VouchCopy.sendError(APIError.server(status: 400, code: "invalid_body", message: "Choose yes or no; a note can be up to 280 characters.")),
            "Choose yes or no; a note can be up to 280 characters."
        )
        XCTAssertEqual(VouchCopy.sendError(URLError(.notConnectedToInternet)), "Couldn't send your answer. Try again.")
        XCTAssertEqual(VouchCopy.sendError(APIError.badStatus(502)), "Couldn't send your answer. Try again.")
    }

    // MARK: - The note

    func testABlankNoteIsNoNote() {
        XCTAssertNil(VouchNote.body(from: ""))
        XCTAssertNil(VouchNote.body(from: "  \n\u{FEFF} "))
        XCTAssertTrue(VouchNote.isSendable(""))
    }

    func testTheNoteIsTrimmedLikeJavaScript() {
        XCTAssertEqual(VouchNote.body(from: "  Known her for years.\n"), "Known her for years.")
        XCTAssertEqual(VouchNote.body(from: "\u{0085}hi"), "\u{0085}hi", "NEL is not JS whitespace")
    }

    func testUpTo280UTF16UnitsAfterTrimming() {
        XCTAssertTrue(VouchNote.isSendable(String(repeating: "x", count: 280)))
        XCTAssertTrue(VouchNote.isSendable("  " + String(repeating: "x", count: 280) + " "))
        XCTAssertFalse(VouchNote.isSendable(String(repeating: "x", count: 281)))
        XCTAssertTrue(VouchNote.isSendable(String(repeating: "💅", count: 140)))
        XCTAssertFalse(VouchNote.isSendable(String(repeating: "💅", count: 141)), "282 UTF-16 units")
    }

    func testTheCounterShowsNearTheLimit() {
        XCTAssertNil(VouchNote.counter(for: String(repeating: "x", count: 239)))
        XCTAssertEqual(VouchNote.counter(for: String(repeating: "x", count: 240)), "40 left")
        XCTAssertEqual(VouchNote.counter(for: String(repeating: "x", count: 283)), "3 too many")
    }

    // MARK: - The body

    func testTheAnswerBodyLeavesOutAMissingNote() throws {
        let yes = try JSONSerialization.jsonObject(with: JSONEncoder().encode(ConfirmationAnswer(answer: .yes, note: nil))) as? [String: String]
        XCTAssertEqual(yes, ["answer": "YES"])
        let no = try JSONSerialization.jsonObject(with: JSONEncoder().encode(ConfirmationAnswer(answer: .no, note: "Met once"))) as? [String: String]
        XCTAssertEqual(no, ["answer": "NO", "note": "Met once"])
    }

    func testTheAnswerIsBuiltFromTheForm() {
        XCTAssertNil(ConfirmationAnswer.from(choice: nil, note: ""), "an answer must be chosen")
        XCTAssertEqual(ConfirmationAnswer.from(choice: .yes, note: "  "), ConfirmationAnswer(answer: .yes, note: nil))
        XCTAssertEqual(ConfirmationAnswer.from(choice: .no, note: " Hm "), ConfirmationAnswer(answer: .no, note: "Hm"))
        XCTAssertNil(ConfirmationAnswer.from(choice: .yes, note: String(repeating: "x", count: 281)))
    }
}
