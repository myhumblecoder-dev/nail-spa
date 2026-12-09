import XCTest

/// An empty menu (#197, ADR 0120): a client is told Yoyo isn't taking
/// bookings yet, not that she is fully booked, and Yoyo's Today and Calendar
/// say why nobody can book and take her to Settings › Menu.
///
/// The menu is one table shared by the suite: every test takes the seeded
/// services off it through Yoyo's own API and puts back exactly those in its
/// teardown; the next run's seed puts back anything a crash left.
final class EmptyMenuUITests: XCTestCase {
    private var owner: UITestAPI!

    override func setUpWithError() throws {
        try super.setUpWithError()
        continueAfterFailure = false
        owner = try UITestAPI.signIn("persona_owner")
        try emptyTheMenu()
    }

    /// Switches off every active service, and switches them on again after
    /// the test whatever it does.
    private func emptyTheMenu() throws {
        let menu = (try owner.call("GET", "/api/v1/owner/services").json["services"] as? [[String: Any]]) ?? []
        let active = menu.filter { $0["active"] as? Bool == true }.compactMap { $0["id"] as? String }
        addTeardownBlock { [owner] in
            for id in active { _ = try? owner?.call("PATCH", "/api/v1/owner/services/\(id)", body: ["active": true]) }
        }
        for id in active {
            let reply = try owner.call("PATCH", "/api/v1/owner/services/\(id)", body: ["active": false])
            XCTAssertEqual(reply.status, 200, "switching off \(id): \(reply.json)")
        }
        let today = try owner.call("GET", "/api/v1/owner/today").json
        XCTAssertEqual(today["menuIssue"] as? String, "no_services", "the server doesn't report the empty menu")
    }

    private func tap(_ element: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(element.waitForExistence(timeout: UITestApp.timeout), "missing \(element)", file: file, line: line)
        element.tap()
    }

    /// A client with no visit opens Book: the honest line and Message Yoyo,
    /// never "fully booked".
    func testAClientIsToldSheIsNotTakingBookingsYet() throws {
        // The App Review persona: a client with no seeded visit. Another
        // test may have booked it one; one visit at a time would hide Book.
        let demo = try UITestAPI.signIn("persona_demo")
        let upcoming = (try demo.call("GET", "/api/v1/bookings").json["upcoming"] as? [[String: Any]]) ?? []
        for visit in upcoming {
            if let id = visit["id"] as? String { try demo.call("DELETE", "/api/v1/bookings/\(id)") }
        }

        let app = UITestApp.launch(as: "persona_demo")
        tap(app.buttons["visit.book"])

        let line = app.staticTexts["book.closedWindow"]
        XCTAssertTrue(line.waitForExistence(timeout: UITestApp.timeout), "no closed-window line on Book")
        XCTAssertTrue(line.label.hasSuffix(" isn't taking bookings yet."), line.label)
        XCTAssertFalse(line.label.contains("fully booked"), line.label)
        XCTAssertTrue(app.buttons["book.messageOwner"].exists, "no way to message her")
        attachScreenshot("book-not-taking-bookings")
    }

    /// Yoyo's Today says clients can't book and why; the button opens
    /// Settings › Menu. Calendar says the same.
    func testTheOwnerIsPromptedToAddAServiceOnTodayAndCalendar() throws {
        let app = UITestApp.launch(as: "persona_owner")

        let prompt = app.descendants(matching: .any)["menuIssue.text"]
        XCTAssertTrue(prompt.waitForExistence(timeout: UITestApp.timeout), "no menu prompt on Today")
        XCTAssertTrue(prompt.label.contains("Clients can't book yet."), prompt.label)
        attachScreenshot("today-menu-prompt")

        tap(app.tabBars.buttons["Calendar"])
        let onCalendar = app.descendants(matching: .any)["menuIssue.text"]
        XCTAssertTrue(onCalendar.waitForExistence(timeout: UITestApp.timeout), "no menu prompt on Calendar")
        attachScreenshot("calendar-menu-prompt")

        tap(app.buttons["menuIssue.menu"])
        XCTAssertTrue(app.buttons["menu.add"].waitForExistence(timeout: UITestApp.timeout), "the prompt didn't open Settings › Menu")
        XCTAssertTrue(app.tabBars.buttons["Settings"].isSelected, "Menu opened outside the Settings tab")
    }
}
