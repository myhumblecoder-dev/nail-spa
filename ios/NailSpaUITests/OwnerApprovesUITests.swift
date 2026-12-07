import XCTest

/// Yoyo's request card against the local stack (epics S7.7, ux-design §4.6).
///
/// The seed has one card ready for her, Jamie Ortiz's (`req_jamie`,
/// WITH_OWNER, AI summary), and Priya Shah's still confirming (`req_priya`).
/// Approving Jamie is the one decision a run can make: the push tests need
/// Priya's card as seeded, so the decline is exercised up to its
/// confirmation and cancelled, and the decline call itself is covered by
/// OwnerRequestsAPITests. Each `scripts/ios-test.sh ui` run re-seeds.
final class OwnerApprovesUITests: XCTestCase {
    private let timeout = UITestApp.timeout

    override func setUp() {
        super.setUp()
        continueAfterFailure = false
    }

    /// "Owner approves a card (smoke)", "Decline confirmation copy" and
    /// "Push for a decided request", in the order one card allows.
    func testOwnerApprovesTheSeededCard() throws {
        let owner = try signIn("persona_owner")
        let seeded = try call("GET", "/api/v1/owner/requests/req_jamie", token: owner)
        let status = (seeded["request"] as? [String: Any])?["status"] as? String
        guard status == "WITH_OWNER" else {
            throw Failure("req_jamie is \(status ?? "missing"), not WITH_OWNER: re-seed (pnpm db:seed) and run again")
        }

        let app = UITestApp.launch(as: "persona_owner")

        // Today's "Needs you" leads to the cards ready for her.
        let needsYou = app.buttons["needsYou.requests"]
        XCTAssertTrue(needsYou.waitForExistence(timeout: timeout), "no requests row on Today")
        needsYou.tap()
        assertTabSelected(app, "People")

        let row = app.buttons["requests.row.req_jamie"]
        XCTAssertTrue(row.waitForExistence(timeout: timeout), "Jamie is not in Ready")
        XCTAssertTrue(row.label.contains("1 of 2 confirmed · 1 warning"), row.label)
        row.tap()

        // Each named person's row, the warning, and the summary: a template
        // over the facts, so no AI label (ADR 0111).
        assertLabel(app, "request.row.0", "Kara Lee confirmed: Yes. Note: Gym friend, lovely.")
        assertLabel(app, "request.row.1", "Mia Chen: no answer before the deadline.")
        assertLabel(app, "request.warning.0", "Warning: Someone they named didn't answer before the deadline.")
        assertLabel(app, "request.summaryTitle", "Summary")
        XCTAssertFalse(
            app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'by AI'")).firstMatch.exists,
            "an AI label is still on the card"
        )
        attachScreenshot("request-card")

        // Decline asks first; Cancel changes nothing.
        app.buttons["request.decline"].tap()
        let declineAlert = app.alerts["Decline Jamie Ortiz? They'll see a polite message in the app. They won't be told why."]
        XCTAssertTrue(declineAlert.waitForExistence(timeout: timeout), "no decline confirmation")
        attachScreenshot("decline-confirmation")
        declineAlert.buttons["Cancel"].tap()
        XCTAssertTrue(app.buttons["request.approve"].waitForExistence(timeout: timeout))

        // Approve names who confirmed (ADR 0070), then the card moves to Decided.
        app.buttons["request.approve"].tap()
        let approveAlert = app.alerts[
            "Approve Jamie Ortiz? They'll join via request (confirmed by Kara Lee) and can book right away."
        ]
        XCTAssertTrue(approveAlert.waitForExistence(timeout: timeout), "no approve confirmation")
        approveAlert.buttons["Approve"].tap()

        let decided = app.buttons["requests.row.req_jamie"]
        XCTAssertTrue(decided.waitForExistence(timeout: timeout), "Jamie is not in Decided")
        XCTAssertTrue(app.segmentedControls["requests.filter"].buttons["Decided"].isSelected)
        waitFor(decided, labelContains: "Approved")
        attachScreenshot("decided-list")

        // From Decided the card opens read-only.
        decided.tap()
        assertShows(app, identifier: "route.request.req_jamie")
        let statusLine = app.descendants(matching: .any)["request.status"]
        XCTAssertTrue(statusLine.waitForExistence(timeout: timeout))
        XCTAssertTrue(statusLine.label.hasPrefix("Approved"), statusLine.label)
        XCTAssertFalse(app.buttons["request.approve"].exists)
        XCTAssertFalse(app.buttons["request.decline"].exists)

        // A push or link for the decided card lands on Requests with the banner (ux §4.10).
        // The banner shows for 4 seconds, and iOS may or may not ask "Open in
        // “YoCandy”?" first, so one loop answers the question if it comes and
        // looks for the banner meanwhile (UITestApp.open's 3-second wait for
        // the question would use up most of the banner's time).
        app.open(URL(string: "nailspa://owner/requests/req_jamie")!)
        let banner = app.staticTexts["That request has already been decided."]
        let confirm = UITestApp.springboard.buttons["Open"]
        let deadline = Date().addingTimeInterval(timeout)
        var sawBanner = false
        while Date() < deadline, !sawBanner {
            if confirm.exists { confirm.tap() }
            sawBanner = banner.exists
        }
        XCTAssertTrue(sawBanner, "no banner")
        assertTabSelected(app, "People")
        XCTAssertTrue(app.segmentedControls["requests.filter"].exists, "not on Requests")
        attachScreenshot("decided-push-banner")
    }

    /// A confirming card is read-only (ADR 0003): rows, no buttons.
    func testAConfirmingCardIsReadOnly() {
        let app = UITestApp.launch(as: "persona_owner")
        let people = app.tabBars.buttons["People"]
        XCTAssertTrue(people.waitForExistence(timeout: timeout))
        people.tap()

        let requests = app.segmentedControls["people.section"].buttons["Requests"]
        XCTAssertTrue(requests.waitForExistence(timeout: timeout))
        requests.tap()
        let confirming = app.segmentedControls["requests.filter"].buttons["Confirming"]
        XCTAssertTrue(confirming.waitForExistence(timeout: timeout))
        confirming.tap()

        let row = app.buttons["requests.row.req_priya"]
        XCTAssertTrue(row.waitForExistence(timeout: timeout), "Priya is not in Confirming")
        row.tap()

        // Rows come in the server's order, which this test doesn't pin.
        let first = app.descendants(matching: .any)["request.row.0"]
        XCTAssertTrue(first.waitForExistence(timeout: timeout))
        let labels = Set([first.label, app.descendants(matching: .any)["request.row.1"].label])
        XCTAssertEqual(labels, ["Kara Lee: no answer yet.", "No client matched \"Jen S.\"."])
        let statusLine = app.descendants(matching: .any)["request.status"]
        XCTAssertTrue(statusLine.label.hasPrefix("Waiting on the people they named"), statusLine.label)
        XCTAssertFalse(app.buttons["request.approve"].exists)
        XCTAssertFalse(app.buttons["request.decline"].exists)
        attachScreenshot("confirming-card")
    }

    // MARK: - Helpers

    private func assertLabel(
        _ app: XCUIApplication, _ identifier: String, _ label: String, file: StaticString = #filePath, line: UInt = #line
    ) {
        let element = app.descendants(matching: .any)[identifier]
        XCTAssertTrue(element.waitForExistence(timeout: timeout), "no \(identifier)", file: file, line: line)
        XCTAssertEqual(element.label, label, file: file, line: line)
    }

    private func waitFor(_ element: XCUIElement, labelContains text: String, file: StaticString = #filePath, line: UInt = #line) {
        let predicate = NSPredicate(format: "label CONTAINS %@", text)
        let wait = XCTNSPredicateExpectation(predicate: predicate, object: element)
        XCTAssertEqual(XCTWaiter.wait(for: [wait], timeout: timeout), .completed, "\(element.label) never contained \(text)", file: file, line: line)
    }

    private struct Failure: Error, CustomStringConvertible {
        let description: String
        init(_ description: String) { self.description = description }
    }

    private func signIn(_ persona: String) throws -> String {
        let reply = try call("POST", "/api/dev/signin", body: ["persona": persona])
        return try XCTUnwrap(reply["token"] as? String)
    }

    private func call(_ method: String, _ path: String, token: String? = nil, body: [String: Any]? = nil) throws -> [String: Any] {
        var request = URLRequest(url: URL(string: UITestApp.baseURL + path)!)
        request.httpMethod = method
        if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        var result: (Data?, URLResponse?, Error?)
        let done = DispatchSemaphore(value: 0)
        URLSession.shared.dataTask(with: request) { data, response, error in
            result = (data, response, error)
            done.signal()
        }.resume()
        guard done.wait(timeout: .now() + timeout) == .success else { throw Failure("\(method) \(path) timed out") }
        if let error = result.2 { throw error }
        let status = (result.1 as? HTTPURLResponse)?.statusCode ?? 0
        let json = result.0.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] } ?? [:]
        guard (200..<300).contains(status) else { throw Failure("\(method) \(path) → \(status) \(json)") }
        return json
    }
}
