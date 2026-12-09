import XCTest

/// Taking a pending request back to send a corrected one (ADR 0119,
/// ux-design §4.2 step 5), against the local stack.
///
/// Priya's seeded request must stay as it is for the vouch and push tests,
/// so the requester here is a brand-new person (`UITestNewcomer`) who sends
/// a request through the API first, and is deleted at the end.
final class WithdrawRequestUITests: XCTestCase {
    private let timeout = UITestApp.timeout
    private var person: UITestNewcomer?

    override func setUp() {
        super.setUp()
        continueAfterFailure = false
    }

    override func tearDown() {
        person?.delete()
        person = nil
        super.tearDown()
    }

    /// Smoke: "Request sent" offers "Withdraw request"; confirming it brings
    /// back the join form, with the name filled in, and a corrected request
    /// lands on "Request sent" again.
    func testARequesterWithdrawsAndSeesTheFormAgain() throws {
        let first = "Wren"
        let person = try UITestNewcomer.signUp(name: "\(first) \(Self.lettersOnlySuffix())")
        self.person = person
        try person.requestToJoinThroughTheAPI(knownMembers: ["Zed Nobody", "Yusuf Nobody"])

        let app = try UITestApp.launch(as: person)
        XCTAssertTrue(app.staticTexts["Thanks, \(first)."].waitForExistence(timeout: timeout), "no request-sent screen")

        let withdraw = app.buttons["request.withdraw"]
        XCTAssertTrue(withdraw.waitForExistence(timeout: timeout), "no Withdraw request")
        attachScreenshot("request-sent-with-withdraw")

        // It asks first, and Cancel changes nothing.
        withdraw.tap()
        let alert = app.alerts["Withdraw your request?"]
        XCTAssertTrue(alert.waitForExistence(timeout: timeout), "no withdraw confirmation")
        XCTAssertTrue(
            alert.staticTexts.matching(NSPredicate(format: "label CONTAINS 'send a corrected one'")).firstMatch.exists,
            "the confirmation doesn't say a corrected request can follow"
        )
        attachScreenshot("withdraw-confirmation")
        alert.buttons["Cancel"].tap()
        XCTAssertTrue(app.staticTexts["Thanks, \(first)."].exists)

        withdraw.tap()
        XCTAssertTrue(alert.waitForExistence(timeout: timeout))
        alert.buttons["Withdraw request"].tap()

        // needs_door again: the form, with the name the server holds.
        let phrase = app.textFields["join.phrase"]
        XCTAssertTrue(phrase.waitForExistence(timeout: timeout), "no join form after withdrawing")
        XCTAssertEqual(app.textFields["join.name"].value as? String, person.name)
        attachScreenshot("join-form-after-withdraw")

        // A corrected request goes through as any other.
        type("babycakes", into: phrase)
        type("Zed Nobody", into: app.textFields["join.member1"])
        type("Xena Nobody", into: app.textFields["join.member2"])
        let send = app.buttons["join.send"]
        XCTAssertTrue(send.waitForExistence(timeout: timeout))
        send.tap()
        XCTAssertTrue(app.staticTexts["Thanks, \(first)."].waitForExistence(timeout: timeout), "no request-sent screen after resending")
    }

    // MARK: - Helpers

    /// A surname of letters only (the person-name rule refuses digits), so
    /// each run's person is new.
    static func lettersOnlySuffix() -> String {
        let letters = Array("abcdefghijklmnopqrstuvwxyz")
        return "Q" + String((0..<7).map { _ in letters.randomElement()! })
    }

    private func type(_ text: String, into field: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(field.waitForExistence(timeout: timeout), "no \(field)", file: file, line: line)
        field.coordinate(withNormalizedOffset: CGVector(dx: 0.95, dy: 0.5)).tap()
        field.typeText(text)
    }
}
