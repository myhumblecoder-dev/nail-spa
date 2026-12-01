import XCTest

/// How every UI test starts the app. Needs the local stack: run through
/// `scripts/ios-test.sh ui`, which seeds the database, starts the server and
/// passes its URL in `NAILSPA_API_BASE_URL` (via xcodebuild's `TEST_RUNNER_`
/// prefix).
enum UITestApp {
    static let timeout: TimeInterval = 20

    static var baseURL: String {
        ProcessInfo.processInfo.environment["NAILSPA_API_BASE_URL"] ?? "http://localhost:3000"
    }

    static let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")

    /// Signs in as `persona`, or, with nil, starts signed out: the session
    /// lives in the Keychain, which outlives the app between tests, so a test
    /// without a persona must clear it (`-UITestResetSession`) or it would
    /// pass or fail depending on which test ran before it.
    static func launch(as persona: String?, extraArguments: [String] = []) -> XCUIApplication {
        let app = XCUIApplication()
        var arguments = ["-APIBaseURL", baseURL]
        if let persona {
            arguments += ["-UITestPersona", persona]
        } else {
            arguments.append("-UITestResetSession")
        }
        app.launchArguments = arguments + extraArguments
        app.launch()
        return app
    }

    /// Opens a link the way `xcrun simctl openurl` does. iOS asks "Open in
    /// “Nail Spa”?" for a custom scheme opened from outside the app; the
    /// test answers it as a person would.
    static func open(_ link: String, in app: XCUIApplication) {
        app.open(URL(string: link)!)
        let confirm = springboard.buttons["Open"]
        if confirm.waitForExistence(timeout: 3) { confirm.tap() }
    }
}

extension XCTestCase {
    func assertTabSelected(
        _ app: XCUIApplication, _ title: String, file: StaticString = #filePath, line: UInt = #line
    ) {
        let tab = app.tabBars.buttons[title]
        XCTAssertTrue(tab.waitForExistence(timeout: UITestApp.timeout), "no tab \(title)", file: file, line: line)
        let selected = NSPredicate(format: "isSelected == true")
        let wait = XCTNSPredicateExpectation(predicate: selected, object: tab)
        XCTAssertEqual(XCTWaiter.wait(for: [wait], timeout: UITestApp.timeout), .completed, "\(title) is not selected", file: file, line: line)
    }

    func assertShows(
        _ app: XCUIApplication, identifier: String, file: StaticString = #filePath, line: UInt = #line
    ) {
        let element = app.descendants(matching: .any)[identifier]
        XCTAssertTrue(element.waitForExistence(timeout: UITestApp.timeout), "no \(identifier)", file: file, line: line)
    }

    /// Kept in the result bundle, so a run shows where each route landed.
    func attachScreenshot(_ name: String) {
        let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
    }
}
