import XCTest

/// Each persona lands on the root for its stage and role (epics S4.2).
/// Needs the local stack: run through `scripts/ios-test.sh ui`, which seeds
/// the database, starts the server and passes its URL in
/// `NAILSPA_API_BASE_URL` (via xcodebuild's `TEST_RUNNER_` prefix).
final class PersonaLaunchUITests: XCTestCase {
    private let timeout: TimeInterval = 20

    private var baseURL: String {
        ProcessInfo.processInfo.environment["NAILSPA_API_BASE_URL"] ?? "http://localhost:3000"
    }

    override func setUp() {
        super.setUp()
        continueAfterFailure = false
    }

    private func launch(as persona: String) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-UITestPersona", persona, "-APIBaseURL", baseURL]
        app.launch()
        return app
    }

    private func assertTabs(_ app: XCUIApplication, _ titles: [String], file: StaticString = #filePath, line: UInt = #line) {
        let bar = app.tabBars.firstMatch
        XCTAssertTrue(bar.waitForExistence(timeout: timeout), "no tab bar", file: file, line: line)
        for title in titles {
            XCTAssertTrue(bar.buttons[title].exists, "missing tab \(title)", file: file, line: line)
        }
        XCTAssertEqual(bar.buttons.count, titles.count, "tabs: \(bar.buttons.allElementsBoundByIndex.map(\.label))", file: file, line: line)
    }

    private func assertText(_ app: XCUIApplication, _ text: String, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(app.staticTexts[text].waitForExistence(timeout: timeout), "no \"\(text)\"", file: file, line: line)
    }

    func testOwnerLandsOnOwnerTabs() {
        assertTabs(launch(as: "persona_owner"), ["Today", "Calendar", "People", "Messages", "Settings"])
    }

    func testLevelOneClientHasTheInviteTab() {
        assertTabs(launch(as: "persona_l1"), ["Visit", "Messages", "Invite", "Account"])
    }

    /// ADR 0066: absent, not disabled.
    func testLevelTwoClientHasNoInviteTab() {
        let app = launch(as: "persona_l2")
        assertTabs(app, ["Visit", "Messages", "Account"])
        XCTAssertFalse(app.tabBars.buttons["Invite"].exists)
    }

    func testRequesterSeesRequestSent() {
        assertText(launch(as: "persona_requester"), "Thanks, Priya.")
    }

    func testNewcomerStartsAtVerifyPhone() {
        assertText(launch(as: "persona_newcomer"), "Verify your phone")
    }

    /// ADR 0069: the neutral screen, with only Sign out.
    func testRemovedSeesTheNeutralScreen() {
        let app = launch(as: "persona_removed")
        assertText(app, "She isn't able to take new clients right now.")
        XCTAssertTrue(app.buttons["signOut"].exists)
        XCTAssertFalse(app.tabBars.firstMatch.exists)
    }

    /// Account → Developer → Sign out returns to the picker, and picking
    /// another persona from it lands on that persona's root.
    func testSignOutReturnsToThePickerAndPickingSignsIn() {
        let app = launch(as: "persona_l1")
        let account = app.tabBars.buttons["Account"]
        XCTAssertTrue(account.waitForExistence(timeout: timeout))
        account.tap()

        let signOut = app.buttons["developer.signOut"]
        XCTAssertTrue(signOut.waitForExistence(timeout: timeout))
        signOut.tap()

        assertText(app, "Developer: sign in as…")
        let mia = app.buttons["persona.persona_l2"]
        XCTAssertTrue(mia.waitForExistence(timeout: timeout))
        mia.tap()

        assertTabs(app, ["Visit", "Messages", "Account"])
    }
}
