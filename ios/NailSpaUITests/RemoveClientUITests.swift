import XCTest

/// Yoyo's People › Clients (S8.2, ux-design §3.4, §4.7): the list, Client
/// detail, private notes, the pause row, Message, "+" and Remove.
///
/// The remove smoke removes a throwaway client, not Mia. Removal blocks the
/// person's Apple sign-in and email; the seed undoes that for Mia, but only
/// on a re-seed, and the classes after this one (RescheduleCancelUITests)
/// still sign in as her in the same run. So the test makes "Remy Vance":
/// signed up with an Apple ID of her own, invited by Kara (one of Kara's ten
/// invites a day; a seeded run uses eight), and booked on the last open day
/// so the sheet has a visit to cancel. At the end she is deleted, which
/// takes her row out of every list.
///
/// Nothing here creates an invite from the app, and the note on Kara is
/// deleted again, so the class leaves the seed as it found it apart from
/// Remy's block rows (a random Apple `sub`, matching nobody).
final class RemoveClientUITests: XCTestCase {
    private var removedPeople: [UITestNewcomer] = []

    override func setUp() {
        super.setUp()
        continueAfterFailure = false
    }

    override func tearDown() {
        // Removal ended her session; a fresh Apple sign-in finds her REMOVED
        // user and may delete it (ADR 0105, 0116).
        for person in removedPeople {
            if let token = try? person.appleIdentityToken(),
               let reply = try? UITestAPI.anonymous("POST", "/api/v1/auth/apple", body: ["identityToken": token]),
               let session = reply.json["token"] as? String {
                _ = try? UITestAPI(token: session).call("DELETE", "/api/v1/me", body: ["confirm": "DELETE"])
            }
        }
        removedPeople = []
        super.tearDown()
    }

    // MARK: - Scenarios

    /// "Removed user sees the neutral screen (smoke)", with a throwaway
    /// client in Mia's place (see the class comment).
    func testRemovingAClientListsTheConsequencesMovesThemToRemovedAndClosesTheirApp() throws {
        let remy = try UITestNewcomer.signUp(name: "Remy Vance")
        removedPeople.append(remy)
        let invite = try UITestInvites.create(from: "persona_l1", name: "Remy Vance")
        try remy.acceptThroughTheAPI(code: invite.code)
        let remyId = try XCTUnwrap(remy.api.call("GET", "/api/v1/me").json["id"] as? String)
        let visitDate = try bookTheLastOpenDay(remy.api)

        let app = UITestApp.launch(as: "persona_owner")
        openClient(remyId, searching: "Remy", in: app)
        XCTAssertEqual(app.staticTexts["client.level"].label, "Friend of Kara Lee")
        attachScreenshot("client-detail-remy")

        let remove = app.buttons["client.remove"]
        scroll(to: remove, in: app)
        remove.tap()

        XCTAssertTrue(app.staticTexts["remove.title"].waitForExistence(timeout: UITestApp.timeout), "no Remove sheet")
        XCTAssertEqual(app.staticTexts["remove.title"].label, "Remove Remy Vance?")
        XCTAssertEqual(lines(in: app), [
            "Their visit on \(Self.shortDate(visitDate)) will be cancelled.",
            "The app will show them a short, neutral note.",
            "Their Apple sign-in and email are blocked for good — even if they delete their account.",
            "Kara Lee (who invited them) isn't affected.",
        ])
        XCTAssertTrue(app.buttons["remove.keep"].exists, "no Keep client")
        attachScreenshot("remove-sheet")

        app.buttons["remove.confirm"].tap()

        // Back on the list, under Removed (collapsed until opened).
        let removed = app.staticTexts["clients.removed"]
        XCTAssertTrue(removed.waitForExistence(timeout: UITestApp.timeout), "no Removed section")
        XCTAssertEqual(removed.label, "Removed (1)")
        removed.tap()
        XCTAssertTrue(app.buttons["clients.row.\(remyId)"].waitForExistence(timeout: UITestApp.timeout), "Remy isn't under Removed")
        attachScreenshot("removed-section")

        // The server agrees: removed, and her visit cancelled.
        let owner = try UITestAPI.signIn("persona_owner")
        let detail = try owner.call("GET", "/api/v1/owner/clients/\(remyId)").json["client"] as? [String: Any]
        XCTAssertEqual(detail?["status"] as? String, "REMOVED")
        let history = detail?["history"] as? [[String: Any]] ?? []
        XCTAssertEqual(history.first?["status"] as? String, "CANCELLED", "her visit wasn't cancelled: \(history)")

        // Remy opens the app: the neutral screen, nothing about why.
        app.terminate()
        let hers = try UITestApp.launch(as: remy)
        XCTAssertTrue(
            hers.staticTexts["She isn't able to take new clients right now."].waitForExistence(timeout: UITestApp.timeout),
            "the removed person didn't get the closed screen"
        )
        XCTAssertTrue(hers.staticTexts["Thanks for your interest in Yoyo's."].exists)
        attachScreenshot("removed-closed-screen")
    }

    /// "Private note": add, then edit and delete, so Kara is left as seeded.
    func testAPrivateNoteOnKaraShowsUnderPrivateNotes() throws {
        let app = UITestApp.launch(as: "persona_owner")
        openClient("persona_l1", searching: "Kara", in: app)

        let add = app.buttons["notes.add"]
        scroll(to: add, in: app)
        add.tap()
        let editor = app.textViews["note.editor"]
        XCTAssertTrue(editor.waitForExistence(timeout: UITestApp.timeout), "no note editor")
        editor.typeText("Allergic to acetone")
        app.buttons["note.save"].tap()

        let header = app.descendants(matching: .any)["notes.header"]
        XCTAssertTrue(header.waitForExistence(timeout: UITestApp.timeout), "no Private notes header")
        XCTAssertTrue(header.label.contains("Private notes"), header.label)
        XCTAssertTrue(header.label.contains("Only you can see this"), header.label)
        let note = app.buttons["note.0"]
        XCTAssertTrue(note.waitForExistence(timeout: UITestApp.timeout), "the note didn't show")
        XCTAssertTrue(note.label.contains("Allergic to acetone"), note.label)
        attachScreenshot("private-note")

        // Edit it.
        note.tap()
        XCTAssertTrue(editor.waitForExistence(timeout: UITestApp.timeout))
        // Low and to the right, below the text: the cursor lands at its end.
        editor.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.9)).tap()
        editor.typeText(", use the gentle remover")
        app.buttons["note.save"].tap()
        XCTAssertTrue(
            app.buttons["note.0"].waitForLabel(containing: "use the gentle remover"),
            "the edit didn't show: \(app.buttons["note.0"].label)"
        )

        // Delete it.
        app.buttons["note.0"].tap()
        let delete = app.buttons["note.delete"]
        XCTAssertTrue(delete.waitForExistence(timeout: UITestApp.timeout), "no Delete note")
        delete.tap()
        XCTAssertTrue(app.buttons["note.0"].waitForNonExistence(timeout: UITestApp.timeout), "the note is still there")
    }

    /// Mia (paused after two no-shows): her level, the "Booking paused" row
    /// with Clear (not tapped: later classes sign in as her, paused), no
    /// phone anywhere, and Message opening her thread, whose "View client"
    /// comes back to the real detail.
    func testMiaShowsHerPauseAndMessageOpensHerThread() throws {
        let app = UITestApp.launch(as: "persona_owner")
        openClient("persona_l2", searching: "Mia", in: app)
        XCTAssertEqual(app.staticTexts["client.level"].label, "Friend of Kara Lee")
        XCTAssertTrue(app.descendants(matching: .any)["client.paused"].exists, "no Booking paused row")
        XCTAssertTrue(app.buttons["client.clearPause"].exists, "no Clear")
        XCTAssertEqual(
            app.staticTexts.containing(NSPredicate(format: "label CONTAINS[c] 'phone'")).count, 0,
            "a phone shows on Client detail (ADR 0110)"
        )
        attachScreenshot("client-detail-mia")

        let message = app.buttons["client.message"]
        scroll(to: message, in: app)
        message.tap()
        assertShows(app, identifier: "route.thread.persona_l2")

        let viewClient = app.buttons["thread.viewClient"]
        XCTAssertTrue(viewClient.waitForExistence(timeout: UITestApp.timeout))
        viewClient.tap()
        XCTAssertTrue(app.staticTexts["client.name"].waitForExistence(timeout: UITestApp.timeout), "View client didn't open the detail")
        XCTAssertEqual(app.staticTexts["client.name"].label, "Mia Chen")
    }

    /// "+" in People opens the Invite screen; nothing is created, so no
    /// invite of Yoyo's daily ten is spent.
    func testPlusInPeopleOpensTheInviteScreen() throws {
        let app = UITestApp.launch(as: "persona_owner")
        openPeople(app)
        app.buttons["people.invite"].tap()
        XCTAssertTrue(app.textFields["invite.name"].waitForExistence(timeout: UITestApp.timeout), "no Invite screen")
        XCTAssertTrue(app.buttons["invite.create"].exists)
        attachScreenshot("people-invite")
        app.buttons["invite.done"].tap()
        XCTAssertTrue(app.textFields["invite.name"].waitForNonExistence(timeout: UITestApp.timeout))
    }

    // MARK: - Steps

    private func openPeople(_ app: XCUIApplication) {
        let people = app.tabBars.buttons["People"]
        XCTAssertTrue(people.waitForExistence(timeout: UITestApp.timeout), "no People tab")
        people.tap()
    }

    private func openClient(_ id: String, searching name: String, in app: XCUIApplication) {
        openPeople(app)
        let search = app.textFields["clients.search"]
        XCTAssertTrue(search.waitForExistence(timeout: UITestApp.timeout), "no client search")
        search.tap()
        search.typeText(name)
        let row = app.buttons["clients.row.\(id)"]
        XCTAssertTrue(row.waitForExistence(timeout: UITestApp.timeout), "no row for \(id)")
        row.tap()
        XCTAssertTrue(app.staticTexts["client.name"].waitForExistence(timeout: UITestApp.timeout), "Client detail didn't open")
    }

    private func scroll(to element: XCUIElement, in app: XCUIApplication) {
        for _ in 0..<6 where !(element.exists && element.isHittable) {
            app.swipeUp()
        }
        XCTAssertTrue(element.waitForExistence(timeout: UITestApp.timeout), "no \(element)")
    }

    private func lines(in app: XCUIApplication) -> [String] {
        var out: [String] = []
        for index in 0..<10 {
            let line = app.descendants(matching: .any)["remove.line.\(index)"]
            guard line.exists else { break }
            out.append(line.label)
        }
        return out
    }

    /// Books Remy's Gel manicure at 10:00 on the window's last open day, out
    /// of every other test's way; removal cancels it.
    private func bookTheLastOpenDay(_ api: UITestAPI) throws -> String {
        let dates = (try api.call("GET", "/api/v1/availability").json["dates"] as? [[String: Any]]) ?? []
        let open = dates.compactMap { $0["state"] as? String == "bookable" ? $0["date"] as? String : nil }
        let date = try XCTUnwrap(open.last, "no open day to book")
        let reply = try api.call("POST", "/api/v1/bookings", body: ["serviceId": "svc_gel", "date": date, "startMinute": 600])
        XCTAssertEqual(reply.status, 201, "booking \(date): \(reply.json)")
        return date
    }

    /// "Fri 4 Dec", as OwnerFormat writes a studio date.
    private static func shortDate(_ date: String) -> String {
        let parse = DateFormatter()
        parse.locale = Locale(identifier: "en_US_POSIX")
        parse.timeZone = TimeZone(secondsFromGMT: 0)
        parse.dateFormat = "yyyy-MM-dd"
        let show = DateFormatter()
        show.locale = Locale(identifier: "en_US_POSIX")
        show.timeZone = TimeZone(secondsFromGMT: 0)
        show.dateFormat = "EEE d MMM"
        return parse.date(from: date).map(show.string(from:)) ?? date
    }
}

private extension XCUIElement {
    func waitForLabel(containing text: String, timeout: TimeInterval = UITestApp.timeout) -> Bool {
        let predicate = NSPredicate(format: "label CONTAINS %@", text)
        let wait = XCTNSPredicateExpectation(predicate: predicate, object: self)
        return XCTWaiter.wait(for: [wait], timeout: timeout) == .completed
    }
}
