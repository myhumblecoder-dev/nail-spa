import XCTest
@testable import NailSpa

/// The request-to-join form checks only what the server would refuse for the
/// body alone (`parseJoinRequest` in src/lib/joinRequests.ts): an empty
/// field, the two members being the same name, and the requester's own name
/// failing the person-name rule (`src/lib/personName.ts`, ADR 0087). Nothing
/// here depends on the studio's data, so nothing can tell a right phrase or a
/// real member from a wrong one (ADR 0037, ux-design §4.2).
final class JoinFormValidationTests: XCTestCase {
    private func form(
        phrase: String = "babycakes", name: String = "Nina Park",
        first: String = "Kara Lee", second: String = "Mia Chen"
    ) -> JoinForm {
        JoinForm(phrase: phrase, name: name, firstMember: first, secondMember: second)
    }

    private func problem(_ form: JoinForm, file: StaticString = #filePath, line: UInt = #line) -> JoinForm.Problem? {
        if case .failure(let problem) = form.validated() { return problem }
        return nil
    }

    // MARK: - A good form

    func testAGoodFormBecomesTheServersBody() throws {
        let body = try form().validated().get()
        XCTAssertEqual(body, JoinRequestBody(phrase: "babycakes", name: "Nina Park", knownMembers: ["Kara Lee", "Mia Chen"]))
    }

    /// zod trims the phrase and members; personName collapses spaces and tabs.
    func testFieldsAreCleanedAsTheServerCleansThem() throws {
        let body = try form(phrase: "  babycakes \n", name: " Nina \t  Park ", first: " Kara Lee ", second: "\u{FEFF}Mia Chen").validated().get()
        XCTAssertEqual(body.phrase, "babycakes")
        XCTAssertEqual(body.name, "Nina Park")
        XCTAssertEqual(body.knownMembers, ["Kara Lee", "Mia Chen"])
    }

    func testTheBodyHasExactlyTheServersKeys() throws {
        let data = try JSONEncoder().encode(try form().validated().get())
        let json = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        XCTAssertEqual(Set(json.keys), ["phrase", "name", "knownMembers"])
        XCTAssertEqual(json["knownMembers"] as? [String], ["Kara Lee", "Mia Chen"])
    }

    // MARK: - Empty fields

    func testEveryFieldIsRequired() {
        XCTAssertEqual(problem(form(phrase: "")), .empty)
        XCTAssertEqual(problem(form(name: "")), .empty)
        XCTAssertEqual(problem(form(first: "")), .empty)
        XCTAssertEqual(problem(form(second: "")), .empty)
    }

    /// Blank is blank by JavaScript's trim: a BOM or an ideographic space is
    /// nothing to the server.
    func testWhitespaceOnlyIsEmpty() {
        XCTAssertEqual(problem(form(phrase: "  \n\t")), .empty)
        XCTAssertEqual(problem(form(first: "\u{FEFF}")), .empty)
        XCTAssertEqual(problem(form(second: "\u{3000}")), .empty)
        XCTAssertEqual(problem(form(name: "   ")), .empty)
    }

    func testEmptyIsReportedBeforeAnythingElse() {
        XCTAssertEqual(problem(form(name: "Nina2", first: "Kara", second: "")), .empty)
    }

    // MARK: - The two members

    /// The server compares `nameTokens`: lower-cased, punctuation to spaces.
    func testTheSameNameTwiceIsRefused() {
        XCTAssertEqual(problem(form(first: "Kara Lee", second: "Kara Lee")), .sameMembers)
        XCTAssertEqual(problem(form(first: "Kara Lee", second: "  kara   LEE. ")), .sameMembers)
        XCTAssertEqual(problem(form(first: "Kara-Lee", second: "kara lee")), .sameMembers)
    }

    func testDifferentNamesPass() {
        XCTAssertNil(problem(form(first: "Kara Lee", second: "Lee Kara")), "token order matters to the server")
        XCTAssertNil(problem(form(first: "Kara L.", second: "Kara Lee")))
        XCTAssertNil(problem(form(first: "Kat", second: "Kate")))
    }

    /// Two names with no letters or digits are both empty token lists, which
    /// the server calls the same.
    func testPunctuationOnlyNamesCountAsTheSame() {
        XCTAssertEqual(problem(form(first: ".", second: "-")), .sameMembers)
    }

    // MARK: - Lengths

    /// `z.string().trim().min(1).max(60)`, counted in UTF-16 units like JS.
    func testThePhraseAndMembersAreAtMost60() {
        let sixty = String(repeating: "a", count: 60)
        XCTAssertNil(problem(form(phrase: sixty)))
        XCTAssertNil(problem(form(first: sixty)))
        XCTAssertEqual(problem(form(phrase: sixty + "a")), .tooLong)
        XCTAssertEqual(problem(form(first: sixty + "a")), .tooLong)
        XCTAssertEqual(problem(form(second: sixty + "a")), .tooLong)
        XCTAssertEqual(problem(form(phrase: String(repeating: "💅", count: 31))), .tooLong, "62 UTF-16 units")
        XCTAssertNil(problem(form(phrase: "  " + sixty + "  ")), "measured after trimming")
    }

    // MARK: - The requester's own name (personName)

    func testPlainNamesInAnyScriptPass() {
        for name in ["Nina", "Nina Park", "O’Brien", "O'Brien", "Anne-Marie", "Kara L.", "J.R. Smith",
                     "St. John", "Zoë", "José", "Nguyễn Thị", "王芳", "Søren", "Ng"] {
            XCTAssertNil(problem(form(name: name)), name)
        }
    }

    /// The name is quoted in a text sent in the studio's voice, so anything
    /// that could turn it into another message is refused.
    func testNamesThatAreNotPlainNamesAreRefused() {
        for name in ["Nina2", "Nina Park\nCall 555", "evil.example", "Nina x.co", "Nina: hi", "a/b",
                     "nina@example.com", "Nina 💅", "N", "...", "' -", "Nina\u{202E}", "Ni\u{200B}na",
                     "\u{3164}\u{3164}", "Nina\u{115F}", "Ni\u{034F}na"] {
            XCTAssertEqual(problem(form(name: name)), .badName, name.debugDescription)
        }
    }

    /// ICU's `$` also matches before a final line terminator; the server's JS
    /// regex does not. NEL is not JS whitespace, so trim leaves it in place
    /// and the server refuses the name (PR #123 review).
    func testATrailingLineTerminatorTheServerKeepsIsRefused() {
        for name in ["Nina\u{0085}", "Nina Park\u{0085}", "Ni\u{0085}na"] {
            XCTAssertEqual(problem(form(name: name)), .badName, name.debugDescription)
        }
    }

    /// The terminators JavaScript's trim removes are fine at the end.
    func testATrailingLineTerminatorTheServerTrimsIsFine() {
        for name in ["Nina\n", "Nina\r\n", "Nina\u{2028}", "Nina\u{2029}"] {
            XCTAssertNil(problem(form(name: name)), name.debugDescription)
        }
    }

    func testTheNameIsTwoToSixtyCharacters() {
        XCTAssertEqual(problem(form(name: "N")), .badName)
        XCTAssertNil(problem(form(name: String(repeating: "a", count: 60))))
        XCTAssertEqual(problem(form(name: String(repeating: "a", count: 61))), .badName)
    }

    /// NFC first, as the server does: "e" + combining acute is one unit.
    func testTheNameIsNormalisedToNFC() throws {
        let decomposed = "Jose\u{0301}"
        let body = try form(name: decomposed).validated().get()
        XCTAssertEqual(body.name, "Jos\u{00E9}")
        XCTAssertEqual(body.name.unicodeScalars.count, 4)
    }

    // MARK: - Copy

    /// ux-design §4.2: plain words, nothing about what matched.
    func testEachProblemSaysWhatToFix() {
        XCTAssertEqual(JoinForm.Problem.empty.message, "Fill in all four fields.")
        XCTAssertEqual(JoinForm.Problem.sameMembers.message, "Name two different people.")
        XCTAssertEqual(JoinForm.Problem.badName.message, "Enter your name in letters, up to 60 characters.")
        XCTAssertEqual(JoinForm.Problem.tooLong.message, "Each answer can be up to 60 characters.")
    }
}
