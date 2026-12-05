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

    /// Starts the app as a `UITestNewcomer`, signing in through the shipping
    /// Sign in with Apple code with a testkit token in place of Apple's sheet
    /// (Debug-only `-DevAppleIdentityToken`, #144).
    /// Apple's first-authorisation name goes along (`-DevAppleFullName`), as
    /// the sheet would hand it over; the server keeps the first one it gets.
    static func launch(as person: UITestNewcomer) throws -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = [
            "-APIBaseURL", baseURL,
            "-DevAppleIdentityToken", try person.appleIdentityToken(),
            "-DevAppleFullName", person.name,
        ]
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

/// The phone and terms screens, driven as a person would (S4.4). The dev
/// verify fake accepts only `000000` (architecture §14.5).
enum UITestOnboarding {
    static let code = "000000"

    /// Takes a newcomer from wherever she is in onboarding to the join form:
    /// through the phone step if it shows, then terms if they show. A no-op
    /// if she is already past them (OnboardingUITests ran first on this seed).
    static func bringToTheDoor(
        _ app: XCUIApplication, name: String, number: String, file: StaticString = #filePath, line: UInt = #line
    ) {
        let nameField = app.textFields["phone.name"]
        let agree = app.buttons["terms.agree"]
        let phrase = app.textFields["join.phrase"]
        XCTAssertTrue(
            waitForAny([nameField, agree, phrase]),
            "neither the phone step, the terms nor the join form showed", file: file, line: line
        )
        if nameField.exists {
            sendCode(app, name: name, number: number, file: file, line: line)
            enter(code, in: app, file: file, line: line)
        }
        if agree.waitForExistence(timeout: phrase.exists ? 0 : UITestApp.timeout) {
            XCTAssertTrue(app.staticTexts["terms.text"].waitForExistence(timeout: UITestApp.timeout), "no terms text", file: file, line: line)
            waitUntilEnabled(agree)
            agree.tap()
        }
        XCTAssertTrue(phrase.waitForExistence(timeout: UITestApp.timeout), "no join form", file: file, line: line)
    }

    /// Fills in the phone step and taps "Send code".
    static func sendCode(
        _ app: XCUIApplication, name: String, number: String, file: StaticString = #filePath, line: UInt = #line
    ) {
        let nameField = app.textFields["phone.name"]
        XCTAssertTrue(nameField.waitForExistence(timeout: UITestApp.timeout), "no name field", file: file, line: line)
        replaceText(in: nameField, with: name)
        replaceText(in: app.textFields["phone.number"], with: number)
        app.buttons["phone.send"].tap()
    }

    /// Types a code; six digits submit by themselves.
    static func enter(_ code: String, in app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
        let field = app.textFields["phone.code"]
        XCTAssertTrue(field.waitForExistence(timeout: UITestApp.timeout), "no code field", file: file, line: line)
        waitUntilEnabled(field)
        field.tap()
        field.typeText(code)
    }

    static func replaceText(in field: XCUIElement, with text: String) {
        XCTAssertTrue(field.waitForExistence(timeout: UITestApp.timeout), "no \(field)")
        // At the right-hand end, so every character already there can be deleted.
        field.coordinate(withNormalizedOffset: CGVector(dx: 0.95, dy: 0.5)).tap()
        let existing = (field.value as? String) ?? ""
        // An empty field reports its placeholder as its value.
        if !existing.isEmpty, existing != field.placeholderValue {
            field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: existing.count))
        }
        field.typeText(text)
    }

    static func waitUntilEnabled(_ element: XCUIElement) {
        let enabled = XCTNSPredicateExpectation(predicate: NSPredicate(format: "isEnabled == true"), object: element)
        _ = XCTWaiter.wait(for: [enabled], timeout: UITestApp.timeout)
    }

    private static func waitForAny(_ elements: [XCUIElement]) -> Bool {
        let deadline = Date().addingTimeInterval(UITestApp.timeout)
        while Date() < deadline {
            if elements.contains(where: \.exists) { return true }
            RunLoop.current.run(until: Date().addingTimeInterval(0.25))
        }
        return elements.contains(where: \.exists)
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
