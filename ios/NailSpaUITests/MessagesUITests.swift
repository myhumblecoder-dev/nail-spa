import XCTest

/// Messages between a client and Yoyo (epics S10.3, ADR 0012, ADR 0093),
/// against the seeded local stack (`scripts/ios-test.sh ui`).
final class MessagesUITests: XCTestCase {
    override func setUp() {
        super.setUp()
        continueAfterFailure = false
    }

    /// The smoke scenario: Kara writes, Yoyo sees her thread first and
    /// unread, opens it and replies, and Kara sees the reply.
    func testKaraAndYoyoMessageEachOther() {
        // Unique per run, so a rerun on the same data can't pass on an old message.
        let tag = String(UUID().uuidString.prefix(6))
        let question = "Can I do almond shape? \(tag)"
        let answer = "Of course! \(tag)"

        // Kara sends.
        var app = UITestApp.launch(as: "persona_l1")
        openMessages(app)
        send(question, in: app)
        waitForBubble(question, in: app)
        attachScreenshot("kara-sent")

        // Yoyo: Kara's thread is first, with the unread dot, and the tab has a badge.
        app = UITestApp.launch(as: "persona_owner")
        openMessages(app)
        let first = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'threads.row.'")).firstMatch
        XCTAssertTrue(first.waitForExistence(timeout: UITestApp.timeout))
        XCTAssertEqual(first.identifier, "threads.row.persona_l1", "Kara's thread should be first")
        XCTAssertEqual(first.value as? String, "Unread")
        XCTAssertTrue(first.label.contains(question), "the row previews her message: \(first.label)")
        attachScreenshot("owner-inbox-unread")

        first.tap()
        assertShows(app, identifier: "route.thread.persona_l1")
        waitForBubble(question, in: app)
        XCTAssertTrue(app.buttons["thread.viewClient"].exists, "the thread links to the client")
        send(answer, in: app)
        waitForBubble(answer, in: app)
        attachScreenshot("owner-replied")

        // Back in the inbox the thread is read.
        app.navigationBars.buttons.element(boundBy: 0).tap()
        let row = app.buttons["threads.row.persona_l1"]
        XCTAssertTrue(row.waitForExistence(timeout: UITestApp.timeout))
        let read = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value != 'Unread'"), object: row)
        XCTAssertEqual(XCTWaiter.wait(for: [read], timeout: UITestApp.timeout), .completed, "still unread after opening")

        // Kara sees the reply.
        app = UITestApp.launch(as: "persona_l1")
        openMessages(app)
        waitForBubble(answer, in: app)
        attachScreenshot("kara-sees-reply")
    }

    /// A removed client's thread opens (Yoyo keeps the history) but can't
    /// be replied to (ADR 0093: canReply false).
    func testARemovedClientsThreadIsReadOnly() {
        let app = UITestApp.launch(as: "persona_owner")
        assertTabSelected(app, "Today")

        UITestApp.open("nailspa://owner/threads/persona_removed", in: app)

        assertTabSelected(app, "Messages")
        assertShows(app, identifier: "thread.readOnly")
        XCTAssertFalse(app.descendants(matching: .any)["composer.field"].exists)
        attachScreenshot("removed-read-only")
    }

    /// Send stays off until there is something the server will take.
    func testSendIsOffForABlankDraft() {
        let app = UITestApp.launch(as: "persona_l1")
        openMessages(app)
        let field = app.descendants(matching: .any)["composer.field"]
        XCTAssertTrue(field.waitForExistence(timeout: UITestApp.timeout))
        XCTAssertFalse(app.buttons["composer.send"].isEnabled)
        field.tap()
        field.typeText("   ")
        XCTAssertFalse(app.buttons["composer.send"].isEnabled, "blank is not a message")
    }

    /// A thread left open in a tab she isn't looking at doesn't reload on a
    /// push (that would mark the message read unseen), so it must reload when
    /// she comes back to it (PR #115 review).
    func testAThreadReloadsWhenYoyoComesBackToIt() throws {
        let tag = String(UUID().uuidString.prefix(6))
        let text = "Running 5 min late \(tag)"

        let app = UITestApp.launch(as: "persona_owner")
        UITestApp.open("nailspa://owner/threads/persona_l1", in: app)
        assertShows(app, identifier: "route.thread.persona_l1")
        assertShows(app, identifier: "composer.field")

        app.tabBars.buttons["Today"].tap()
        assertTabSelected(app, "Today")
        try post(text, as: "persona_l1")

        app.tabBars.buttons["Messages"].tap()
        assertShows(app, identifier: "route.thread.persona_l1")
        waitForBubble(text, in: app)
        attachScreenshot("thread-reloaded-on-return")
    }

    /// Issue #196: once the composer had the keyboard there was no way to
    /// put it away. Dragging the messages down takes it away, as in Messages.
    func testDraggingTheMessagesPutsTheKeyboardAway() {
        let app = UITestApp.launch(as: "persona_l1")
        openMessages(app)
        focusComposer(in: app)
        // Send keeps the keyboard, ready for the next message.
        let text = "Keyboard check \(UUID().uuidString.prefix(6))"
        app.descendants(matching: .any)["composer.field"].typeText(text)
        app.buttons["composer.send"].tap()
        waitForBubble(text, in: app)
        XCTAssertTrue(app.keyboards.firstMatch.exists, "Send put the keyboard away")
        let list = app.scrollViews["thread.messages"]
        XCTAssertTrue(list.waitForExistence(timeout: UITestApp.timeout))
        // Interactive, as in Messages: the keyboard goes once the finger
        // drags down into it, so the drag runs from the messages (below the
        // navigation bar; the scroll view runs under it) to the bottom of
        // the screen.
        let start = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.3))
        start.press(forDuration: 0.1, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.97)))
        assertKeyboardGone(in: app)
        attachScreenshot("keyboard-dragged-away")
    }

    /// Issue #196: a tap on the messages takes the keyboard away too.
    func testTappingTheMessagesPutsTheKeyboardAway() {
        let app = UITestApp.launch(as: "persona_l1")
        openMessages(app)
        focusComposer(in: app)
        let list = app.scrollViews["thread.messages"]
        XCTAssertTrue(list.waitForExistence(timeout: UITestApp.timeout))
        list.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.3)).tap()
        assertKeyboardGone(in: app)
    }

    // MARK: -

    private func focusComposer(in app: XCUIApplication) {
        let field = app.descendants(matching: .any)["composer.field"]
        XCTAssertTrue(field.waitForExistence(timeout: UITestApp.timeout))
        let enabled = XCTNSPredicateExpectation(predicate: NSPredicate(format: "isEnabled == true"), object: field)
        XCTAssertEqual(XCTWaiter.wait(for: [enabled], timeout: UITestApp.timeout), .completed, "the composer never enabled")
        field.tap()
        // The on-screen keyboard; a simulator set to use the Mac's keyboard
        // shows none, and this test would prove nothing there.
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: UITestApp.timeout), "no on-screen keyboard")
    }

    private func assertKeyboardGone(in app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
        let gone = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: app.keyboards.firstMatch)
        XCTAssertEqual(XCTWaiter.wait(for: [gone], timeout: 5), .completed, "the keyboard is still up", file: file, line: line)
    }

    /// Kara writes through the API, as if from her own phone.
    /// A thread whose only line is a notice's record (ADR 0110) previews it
    /// as a notice in Yoyo's inbox, never "You: …" (issue #161): she never
    /// wrote it, though it is stored `fromOwner`.
    func testASystemLinePreviewsAsANoticeInYoyosInbox() throws {
        // Yoyo's invite: Kara's 10 a day go to the invite tests.
        let invite = try UITestInvites.create(from: "persona_owner", name: "Noor Vale")
        let person = try UITestNewcomer.signUp(name: "Noor Vale")
        try person.acceptThroughTheAPI(code: invite.code)
        addTeardownBlock { person.delete() }
        let id = try XCTUnwrap(person.api.call("GET", "/api/v1/me").json["id"] as? String)
        // The real notify(), in the dev server: the push and its record line.
        let sent = try UITestAPI.anonymous("POST", "/api/dev/notify", body: [
            "to": id, "event": "request_approved", "key": "uitest-approved:\(id)", "data": [String: Any](),
        ])
        XCTAssertEqual(sent.status, 200, "dev notify: \(sent.json)")

        let app = UITestApp.launch(as: "persona_owner")
        openMessages(app)
        let row = app.buttons["threads.row.\(id)"]
        XCTAssertTrue(row.waitForExistence(timeout: UITestApp.timeout), "no inbox row for the new client")
        XCTAssertTrue(row.label.contains("Notice: Welcome! You can book your first visit now."), row.label)
        XCTAssertFalse(row.label.contains("You:"), row.label)
        attachScreenshot("owner-inbox-notice")
    }

    private func post(_ body: String, as persona: String) throws {
        // An IP literal: ATS leaves those alone, and the runner has no
        // localhost exception of its own.
        let base = URL(string: UITestApp.baseURL.replacingOccurrences(of: "//localhost", with: "//127.0.0.1"))!
        let token: String = try {
            struct Token: Decodable { let token: String }
            var signIn = URLRequest(url: base.appendingPathComponent("api/dev/signin"))
            signIn.httpMethod = "POST"
            signIn.setValue("application/json", forHTTPHeaderField: "Content-Type")
            signIn.httpBody = try JSONSerialization.data(withJSONObject: ["persona": persona])
            return try JSONDecoder().decode(Token.self, from: try fetch(signIn)).token
        }()
        var send = URLRequest(url: base.appendingPathComponent("api/v1/messages"))
        send.httpMethod = "POST"
        send.setValue("application/json", forHTTPHeaderField: "Content-Type")
        send.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        send.httpBody = try JSONSerialization.data(withJSONObject: ["body": body])
        _ = try fetch(send)
    }

    private func fetch(_ request: URLRequest) throws -> Data {
        let done = expectation(description: request.url?.path ?? "")
        var result: Result<Data, Error> = .failure(URLError(.unknown))
        URLSession.shared.dataTask(with: request) { data, response, error in
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            if let data, (200..<300).contains(status) {
                result = .success(data)
            } else {
                result = .failure(error ?? URLError(.badServerResponse))
            }
            done.fulfill()
        }.resume()
        wait(for: [done], timeout: UITestApp.timeout)
        return try result.get()
    }

    private func openMessages(_ app: XCUIApplication) {
        let tab = app.tabBars.buttons["Messages"]
        XCTAssertTrue(tab.waitForExistence(timeout: UITestApp.timeout))
        tab.tap()
        assertTabSelected(app, "Messages")
    }

    private func send(_ text: String, in app: XCUIApplication) {
        let field = app.descendants(matching: .any)["composer.field"]
        XCTAssertTrue(field.waitForExistence(timeout: UITestApp.timeout))
        let enabled = XCTNSPredicateExpectation(predicate: NSPredicate(format: "isEnabled == true"), object: field)
        XCTAssertEqual(XCTWaiter.wait(for: [enabled], timeout: UITestApp.timeout), .completed, "the composer never enabled")
        field.tap()
        field.typeText(text)
        app.buttons["composer.send"].tap()
    }

    /// A delivered bubble (the server's copy, with its time), not the
    /// "Sending…" one.
    private func waitForBubble(_ text: String, in app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
        let bubble = app.descendants(matching: .any)
            .matching(NSPredicate(format: "identifier == 'message.bubble' AND label CONTAINS %@", text))
            .firstMatch
        XCTAssertTrue(bubble.waitForExistence(timeout: UITestApp.timeout), "no bubble \"\(text)\"", file: file, line: line)
        let delivered = XCTNSPredicateExpectation(predicate: NSPredicate(format: "NOT (label CONTAINS 'Sending')"), object: bubble)
        XCTAssertEqual(XCTWaiter.wait(for: [delivered], timeout: UITestApp.timeout), .completed, "\"\(text)\" never sent", file: file, line: line)
    }
}
