import XCTest

/// Yoyo's People › Clients (S8.2, ux-design §3.4, §4.7): the list, Client
/// detail, private notes, the pause row, Message and "+". The remove smoke is
/// `YoyoRemovesMiaUITests` below, which has to run last.
///
/// Nothing here creates an invite or changes a persona for good: the note on
/// Kara is deleted again, Mia's pause is left as it is, and "+" only opens
/// the Invite screen.
final class RemoveClientUITests: XCTestCase {
    override func setUp() {
        super.setUp()
        continueAfterFailure = false
    }

    /// "Private note": add, then edit and delete, so Kara is left as seeded.
    func testAPrivateNoteOnKaraShowsUnderPrivateNotes() throws {
        let app = UITestApp.launch(as: "persona_owner")
        openClient("persona_l1", searching: "Kara", in: app)

        let add = app.buttons["notes.add"]
        scrollUntilHittable(add, in: app)
        add.tap()
        let editor = app.textViews["note.editor"]
        XCTAssertTrue(editor.waitForExistence(timeout: UITestApp.timeout), "no note editor")
        editor.typeText("Allergic to acetone")
        // Return is a new line here, so Done puts the keyboard away (#196).
        let done = app.buttons["keyboard.done"]
        XCTAssertTrue(done.waitForExistence(timeout: UITestApp.timeout), "no Done above the keyboard")
        done.tap()
        XCTAssertTrue(app.keyboards.firstMatch.waitForNonExistence(timeout: 5), "the keyboard is still up")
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
    /// with Clear (not tapped here: RescheduleCancelUITests signs in as her
    /// later), no phone anywhere, and Message opening her thread, whose
    /// "View client" comes back to the real detail.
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
        scrollUntilHittable(message, in: app)
        message.tap()
        assertShows(app, identifier: "route.thread.persona_l2")

        let viewClient = app.buttons["thread.viewClient"]
        XCTAssertTrue(viewClient.waitForExistence(timeout: UITestApp.timeout))
        viewClient.tap()
        XCTAssertTrue(app.staticTexts["client.name"].waitForExistence(timeout: UITestApp.timeout), "View client didn't open the detail")
        XCTAssertEqual(app.staticTexts["client.name"].label, "Mia Chen")
    }

    /// "+" in People opens the Invite screen; nothing is created, so none of
    /// Yoyo's ten invites a day is spent.
    func testPlusInPeopleOpensTheInviteScreen() throws {
        let app = UITestApp.launch(as: "persona_owner")
        openPeopleTab(app)
        app.buttons["people.invite"].tap()
        XCTAssertTrue(app.textFields["invite.name"].waitForExistence(timeout: UITestApp.timeout), "no Invite screen")
        XCTAssertTrue(app.buttons["invite.create"].exists)
        attachScreenshot("people-invite")
        app.buttons["invite.done"].tap()
        XCTAssertTrue(app.textFields["invite.name"].waitForNonExistence(timeout: UITestApp.timeout))
    }
}

/// "Removed user sees the neutral screen (smoke)", with Mia as the issue has
/// it (#31), plus the issue's hand check: Clear pause, then remove her.
///
/// **Runs last on purpose.** XCTest runs classes in name order, and this
/// name sorts after every other class. Removing Mia ends her for the rest of
/// the run: her sessions go, and her Apple sign-in and email are blocked.
/// Classes before this one (Booking, Notifications, PersonaLaunch,
/// RescheduleCancel and others) still need her as seeded. The seed puts her
/// back (status, pause, visits and blocks; `prisma/seed.ts`), so every
/// `scripts/ios-test.sh ui` run starts with her again. A run of this class
/// without a re-seed stops at once and says so.
///
/// Not a throwaway client: making one takes Apple sign-ins (sign-up, then
/// the app), and the classes before this one already use all 30 of an
/// hour's `signin:ip` window. A throwaway made here got
/// `429 too_many_attempts` in a full run.
final class YoyoRemovesMiaUITests: XCTestCase {
    override func setUp() {
        super.setUp()
        continueAfterFailure = false
    }

    func testYoyoClearsMiasPauseRemovesHerAndMiaSeesTheNeutralScreen() throws {
        let owner = try UITestAPI.signIn("persona_owner")
        let before = try owner.call("GET", "/api/v1/owner/clients/persona_l2").json["client"] as? [String: Any]
        guard before?["status"] as? String == "ACTIVE", before?["bookingPaused"] as? Bool == true else {
            XCTFail("Mia isn't as seeded (\(before?["status"] ?? "missing")): re-seed (pnpm db:seed) and run again")
            return
        }

        // Yoyo clears the pause in the app.
        var app = UITestApp.launch(as: "persona_owner")
        openClient("persona_l2", searching: "Mia", in: app)
        app.buttons["client.clearPause"].tap()
        XCTAssertTrue(
            app.buttons["client.clearPause"].waitForNonExistence(timeout: UITestApp.timeout),
            "the Booking paused row stayed after Clear"
        )
        attachScreenshot("mia-pause-cleared")

        // Now Mia can book: a visit for the sheet to cancel, on the window's
        // last open day, out of every other test's way.
        let visitDate = try bookTheLastOpenDay(try UITestAPI.signIn("persona_l2"))

        // Reopen her detail so it shows the visit.
        app.terminate()
        app = UITestApp.launch(as: "persona_owner")
        openClient("persona_l2", searching: "Mia", in: app)
        let remove = app.buttons["client.remove"]
        scrollUntilHittable(remove, in: app)
        remove.tap()

        XCTAssertTrue(app.staticTexts["remove.title"].waitForExistence(timeout: UITestApp.timeout), "no Remove sheet")
        XCTAssertEqual(app.staticTexts["remove.title"].label, "Remove Mia Chen?")
        XCTAssertEqual(removeSheetLines(in: app), [
            "Their visit on \(Self.removeSheetDate(visitDate)) will be cancelled.",
            "The app will show them a short, neutral note.",
            "Their Apple sign-in and email are blocked for good — even if they delete their account.",
            "Kara Lee (who invited them) isn't affected.",
        ])
        XCTAssertTrue(app.buttons["remove.keep"].exists, "no Keep client")
        attachScreenshot("remove-sheet")

        app.buttons["remove.confirm"].tap()

        // Back on the list, under Removed (collapsed until opened); the
        // search still reads "Mia", so Rae isn't counted.
        let removed = app.staticTexts["clients.removed"]
        XCTAssertTrue(removed.waitForExistence(timeout: UITestApp.timeout), "no Removed section")
        XCTAssertEqual(removed.label, "Removed (1)")
        removed.tap()
        XCTAssertTrue(app.buttons["clients.row.persona_l2"].waitForExistence(timeout: UITestApp.timeout), "Mia isn't under Removed")
        attachScreenshot("removed-section")

        // The server agrees: removed, and her visit cancelled.
        let after = try owner.call("GET", "/api/v1/owner/clients/persona_l2").json["client"] as? [String: Any]
        XCTAssertEqual(after?["status"] as? String, "REMOVED")
        let history = after?["history"] as? [[String: Any]] ?? []
        XCTAssertEqual(history.first?["date"] as? String, visitDate)
        XCTAssertEqual(history.first?["status"] as? String, "CANCELLED", "her visit wasn't cancelled: \(history)")

        // Mia opens the app: the neutral screen, nothing about why.
        app.terminate()
        let hers = UITestApp.launch(as: "persona_l2")
        XCTAssertTrue(
            hers.staticTexts["She isn't able to take new clients right now."].waitForExistence(timeout: UITestApp.timeout),
            "Mia didn't get the closed screen"
        )
        XCTAssertTrue(hers.staticTexts["Thanks for your interest in Yoyo's."].exists)
        attachScreenshot("removed-closed-screen")
    }
}

/// The steps both classes take.
extension XCTestCase {
    func openPeopleTab(_ app: XCUIApplication) {
        let people = app.tabBars.buttons["People"]
        XCTAssertTrue(people.waitForExistence(timeout: UITestApp.timeout), "no People tab")
        people.tap()
    }

    func openClient(_ id: String, searching name: String, in app: XCUIApplication) {
        openPeopleTab(app)
        let search = app.textFields["clients.search"]
        XCTAssertTrue(search.waitForExistence(timeout: UITestApp.timeout), "no client search")
        search.tap()
        search.typeText(name)
        let row = app.buttons["clients.row.\(id)"]
        XCTAssertTrue(row.waitForExistence(timeout: UITestApp.timeout), "no row for \(id)")
        row.tap()
        XCTAssertTrue(app.staticTexts["client.name"].waitForExistence(timeout: UITestApp.timeout), "Client detail didn't open")
    }

    func scrollUntilHittable(_ element: XCUIElement, in app: XCUIApplication) {
        for _ in 0..<6 where !(element.exists && element.isHittable) {
            app.swipeUp()
        }
        XCTAssertTrue(element.waitForExistence(timeout: UITestApp.timeout), "no \(element)")
    }

    func removeSheetLines(in app: XCUIApplication) -> [String] {
        var out: [String] = []
        for index in 0..<10 {
            let line = app.descendants(matching: .any)["remove.line.\(index)"]
            guard line.exists else { break }
            out.append(line.label)
        }
        return out
    }

    /// A Gel manicure at 10:00 on the window's last open day; its date.
    func bookTheLastOpenDay(_ api: UITestAPI) throws -> String {
        let dates = (try api.call("GET", "/api/v1/availability").json["dates"] as? [[String: Any]]) ?? []
        let open = dates.compactMap { $0["state"] as? String == "bookable" ? $0["date"] as? String : nil }
        let date = try XCTUnwrap(open.last, "no open day to book")
        let reply = try api.call("POST", "/api/v1/bookings", body: ["serviceId": "svc_gel", "date": date, "startMinute": 600])
        XCTAssertEqual(reply.status, 201, "booking \(date): \(reply.json)")
        return date
    }

    /// "Fri 4 Dec", as OwnerFormat writes a studio date.
    static func removeSheetDate(_ date: String) -> String {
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
