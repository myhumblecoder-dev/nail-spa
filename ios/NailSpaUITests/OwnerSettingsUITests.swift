import XCTest

/// Yoyo's Settings (S9.8), against the seeded local stack
/// (`scripts/ios-test.sh ui`), and what her edits change for Kara.
///
/// Settings are one row shared by the whole suite, so every test puts back
/// what it changed in its teardown (hours, phrase, terms; a new service is
/// switched off), and the next run's seed puts back the rest. No test here
/// signs in with Apple: personas only (#179).
final class OwnerSettingsUITests: XCTestCase {
    private var owner: UITestAPI!

    override func setUpWithError() throws {
        try super.setUpWithError()
        continueAfterFailure = false
        owner = try UITestAPI.signIn("persona_owner")
    }

    private func settings() throws -> [String: Any] {
        try XCTUnwrap(owner.call("GET", "/api/v1/owner/settings").json["settings"] as? [String: Any])
    }

    /// Puts `fields` back as they are now, whatever the test does.
    private func restoreAfterwards(_ fields: [String]) throws {
        let now = try settings()
        let body = Dictionary(uniqueKeysWithValues: fields.map { ($0, now[$0] ?? NSNull()) })
        addTeardownBlock { [owner] in
            _ = try? owner?.call("PATCH", "/api/v1/owner/settings", body: body)
        }
    }

    // MARK: - Steps

    private func openSettings(_ app: XCUIApplication) {
        let tab = app.tabBars.buttons["Settings"]
        XCTAssertTrue(tab.waitForExistence(timeout: UITestApp.timeout), "no Settings tab")
        tab.tap()
    }

    private func openRow(_ id: String, in app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
        let row = app.buttons[id]
        XCTAssertTrue(app.scrollTo(row), "no \(id) in Settings", file: file, line: line)
        row.tap()
    }

    private func tap(_ element: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(element.waitForExistence(timeout: UITestApp.timeout), "missing \(element)", file: file, line: line)
        element.tap()
    }

    private func save(_ id: String, in app: XCUIApplication) {
        let button = app.buttons[id]
        XCTAssertTrue(button.waitForExistence(timeout: UITestApp.timeout), "no \(id)")
        UITestOnboarding.waitUntilEnabled(button)
        button.tap()
    }

    /// Kara's Change sheet on a day at least four out: the same day grid,
    /// chips and menu as Book, open even though she already has a visit.
    /// Books her one first if she has none (one visit at a time, so the
    /// Book button would be hidden behind it otherwise either way).
    private func openKarasChange(on day: String) throws -> XCUIApplication {
        let kara = try UITestAPI.signIn("persona_l1")
        let upcoming = try kara.call("GET", "/api/v1/bookings").json["upcoming"] as? [[String: Any]] ?? []
        if upcoming.isEmpty {
            let other = try openDay(atLeast: 6, as: kara, notOn: day)
            let start = try XCTUnwrap(try starts(on: other, as: kara).first)
            try kara.call("POST", "/api/v1/bookings", body: ["serviceId": "svc_gel", "date": other, "startMinute": start.minute])
        }
        let app = UITestApp.launch(as: "persona_l1")
        tap(app.buttons["visit.change"])
        let cell = app.buttons["day.\(day)"]
        if !cell.waitForExistence(timeout: 5) { tap(app.buttons["calendar.next"]) }
        tap(cell)
        return app
    }

    private func openDay(atLeast offset: Int, as api: UITestAPI, notOn excluded: String? = nil) throws -> String {
        let dates = try api.call("GET", "/api/v1/availability").json["dates"] as? [[String: Any]] ?? []
        // dates[0] is tomorrow.
        let day = dates.dropFirst(offset - 1).first { $0["state"] as? String == "bookable" && $0["date"] as? String != excluded }
        return try XCTUnwrap(day?["date"] as? String, "no open day \(offset)+ days out")
    }

    private func starts(on date: String, as api: UITestAPI) throws -> [(minute: Int, serviceIds: [String])] {
        let starts = try api.call("GET", "/api/v1/availability/\(date)").json["starts"] as? [[String: Any]] ?? []
        return starts.compactMap { s in
            guard let minute = s["minute"] as? Int, let ids = s["serviceIds"] as? [String] else { return nil }
            return (minute, ids)
        }
    }

    // MARK: - Menu

    /// Scenario "Add a service": Yoyo adds "Polish change — $20 · 30 min";
    /// Kara sees it in Book's service menu.
    func testAddedServiceShowsInKarasBookFlow() throws {
        let name = "Polish change"
        addTeardownBlock { [owner] in
            // No delete: switched off, as Yoyo would. The next seed turns off
            // anything not in its menu too.
            guard let owner, let menu = try? owner.call("GET", "/api/v1/owner/services").json["services"] as? [[String: Any]] else { return }
            for service in menu where service["name"] as? String == name && service["active"] as? Bool == true {
                if let id = service["id"] as? String {
                    _ = try? owner.call("PATCH", "/api/v1/owner/services/\(id)", body: ["active": false])
                }
            }
        }

        let app = UITestApp.launch(as: "persona_owner")
        openSettings(app)
        openRow("settings.menu", in: app)
        tap(app.buttons["menu.add"])

        let field = app.textFields["service.name"]
        tap(field)
        field.typeText(name)
        let price = app.textFields["service.price"]
        tap(price)
        price.typeText("20")
        // 60 → 30 minutes, a quarter hour a tap.
        let decrement = app.buttons["service.duration-Decrement"]
        tap(decrement)
        tap(decrement)
        let preview = app.staticTexts["service.preview"]
        XCTAssertTrue(preview.waitForExistence(timeout: UITestApp.timeout))
        XCTAssertEqual(preview.label, "Clients see: Polish change — $20 · 30 min")
        save("service.save", in: app)

        // Back on the menu, with the new row.
        let row = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "\(name), 20 dollars, 30 minutes")).firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: UITestApp.timeout), "the new service isn't on the menu")
        attachScreenshot("menu-with-polish-change")
        app.terminate()

        let menu = try XCTUnwrap(owner.call("GET", "/api/v1/owner/services").json["services"] as? [[String: Any]])
        let added = try XCTUnwrap(menu.first { $0["name"] as? String == name && $0["active"] as? Bool == true }, "not saved")
        let id = try XCTUnwrap(added["id"] as? String)
        XCTAssertEqual(added["priceCents"] as? Int, 2000)
        XCTAssertEqual(added["durationMinutes"] as? Int, 30)

        let kara = try UITestAPI.signIn("persona_l1")
        let day = try openDay(atLeast: 4, as: kara)
        let start = try XCTUnwrap(try starts(on: day, as: kara).first { $0.serviceIds.contains(id) }, "no start offers it")
        let karaApp = try openKarasChange(on: day)
        tap(karaApp.buttons["time.\(start.minute)"])
        tap(karaApp.buttons["book.service"])
        XCTAssertTrue(
            karaApp.buttons["Polish change, 20 dollars, 30 minutes"].waitForExistence(timeout: UITestApp.timeout),
            "Kara's Book flow doesn't offer the new service"
        )
        attachScreenshot("kara-sees-polish-change")
    }

    // MARK: - Hours & rules

    /// Opening moved from 9:00 to 10:00 (closing stays 2:00pm): Kara's first
    /// time chip is 10:00am.
    func testChangedHoursMoveKarasFirstTime() throws {
        try restoreAfterwards(["dayStartMinute", "dayEndMinute"])
        XCTAssertEqual(try settings()["dayEndMinute"] as? Int, 840, "the seed's closing time")

        let app = UITestApp.launch(as: "persona_owner")
        openSettings(app)
        openRow("settings.hours", in: app)
        let opens = app.pickerWheels.element(boundBy: 0)
        XCTAssertTrue(opens.waitForExistence(timeout: UITestApp.timeout), "no opening wheel")
        opens.adjust(toPickerWheelValue: "10:00am")
        save("hours.save", in: app)
        XCTAssertTrue(app.staticTexts["settings.saved"].waitForExistence(timeout: UITestApp.timeout), "not saved")
        XCTAssertEqual(try settings()["dayStartMinute"] as? Int, 600)
        attachScreenshot("hours-saved")

        // Back on Settings the row shows the new hours.
        app.navigationBars.buttons.element(boundBy: 0).tap()
        let row = app.buttons["settings.hours"]
        XCTAssertTrue(row.waitForExistence(timeout: UITestApp.timeout))
        XCTAssertTrue(row.label.contains("10:00am–2:00pm"), row.label)
        app.terminate()

        let kara = try UITestAPI.signIn("persona_l1")
        let day = try openDay(atLeast: 4, as: kara)
        let karaApp = try openKarasChange(on: day)
        let first = karaApp.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'time.'")).firstMatch
        XCTAssertTrue(first.waitForExistence(timeout: UITestApp.timeout), "no time chips")
        XCTAssertEqual(first.identifier, "time.600", "the first chip isn't 10:00am")
        XCTAssertFalse(karaApp.buttons["time.540"].exists, "9:00am is still offered")
        attachScreenshot("kara-first-chip-10am")
    }

    /// A refusal shows the server's words under the field (ADR 0085), and
    /// nothing is written.
    func testHoursTheServerRefusesAreExplainedInline() throws {
        try restoreAfterwards(["dayStartMinute", "dayEndMinute"])
        let app = UITestApp.launch(as: "persona_owner")
        openSettings(app)
        openRow("settings.hours", in: app)
        let opens = app.pickerWheels.element(boundBy: 0)
        XCTAssertTrue(opens.waitForExistence(timeout: UITestApp.timeout), "no opening wheel")
        opens.adjust(toPickerWheelValue: "3:00pm") // after closing at 2:00pm
        save("hours.save", in: app)
        let problem = app.staticTexts["settings.problem"]
        XCTAssertTrue(problem.waitForExistence(timeout: UITestApp.timeout), "no inline refusal")
        XCTAssertEqual(problem.label, "Opening time has to be before closing time.")
        XCTAssertEqual(try settings()["dayStartMinute"] as? Int, 540, "a refused edit wrote something")
    }

    // MARK: - Joining

    /// Scenario "Change the secret phrase". That a request with the old
    /// phrase is then filtered is the server's (joinRequests tests); here,
    /// that Yoyo's edit reaches it.
    func testThePhraseAndInviteExpirySave() throws {
        try restoreAfterwards(["secretPhrase", "inviteTtlDays"])
        let app = UITestApp.launch(as: "persona_owner")
        openSettings(app)
        openRow("settings.phrase", in: app)
        let phrase = app.textFields["joining.phrase"]
        UITestOnboarding.replaceText(in: phrase, with: "velvet")
        tap(app.buttons["joining.inviteTtl-Increment"])
        save("joining.save", in: app)
        XCTAssertTrue(app.staticTexts["settings.saved"].waitForExistence(timeout: UITestApp.timeout), "not saved")
        let saved = try settings()
        XCTAssertEqual(saved["secretPhrase"] as? String, "velvet")
        XCTAssertEqual(saved["inviteTtlDays"] as? Int, 8)
    }

    // MARK: - Money

    /// Scenario "Payments log": completed visits with Paid/Unpaid and the
    /// month's totals. Mia's seeded visit last week is completed; it falls
    /// in this month or the last.
    func testThePaymentsLogShowsCompletedVisitsAndMonthTotals() {
        let app = UITestApp.launch(as: "persona_owner")
        openSettings(app)
        openRow("settings.payments", in: app)
        XCTAssertTrue(app.staticTexts["payments.month"].waitForExistence(timeout: UITestApp.timeout), "no month")
        let row = app.descendants(matching: .any)["payments.row.bk_mia_last_week"]
        if !row.waitForExistence(timeout: 5) {
            tap(app.buttons["payments.previousMonth"])
        }
        XCTAssertTrue(row.waitForExistence(timeout: UITestApp.timeout), "Mia's completed visit isn't in the log")
        XCTAssertTrue(row.label.hasSuffix("Paid") || row.label.hasSuffix("Unpaid"), row.label)
        for total in ["payments.total", "payments.paid", "payments.unpaid"] {
            XCTAssertTrue(app.descendants(matching: .any)[total].exists, "no \(total)")
        }
        attachScreenshot("payments-log")
    }

    // MARK: - Home

    /// The address shows here for Yoyo, the one place in the app it does.
    func testTheAddressShowsOnlyBehindHome() {
        let app = UITestApp.launch(as: "persona_owner")
        openSettings(app)
        let row = app.buttons["settings.home"]
        XCTAssertTrue(app.scrollTo(row))
        XCTAssertFalse(row.label.contains("Example Lane"), "the Settings list shows the address: \(row.label)")
        row.tap()
        let address = app.textViews["home.address"].exists ? app.textViews["home.address"] : app.textFields["home.address"]
        XCTAssertTrue(address.waitForExistence(timeout: UITestApp.timeout), "no address field")
        XCTAssertEqual(address.value as? String, "123 Example Lane, Springfield")
    }

    // MARK: - Legal

    /// New studio terms re-ask everyone (ADR 0034): Yoyo is warned before
    /// saving, meets them herself at once, and Kara sees them at her next
    /// launch.
    func testNewTermsReaskKara() throws {
        let originalTerms = try XCTUnwrap(settings()["studioTerms"] as? String)
        // Who had accepted the terms before, so they can be put back past
        // them: new text bumps the version for every member, and the suite's
        // later classes expect their personas where the seed left them.
        let accepted = try Self.personasPastTerms()
        addTeardownBlock { [owner] in
            _ = try? owner?.call("PATCH", "/api/v1/owner/settings", body: ["studioTerms": originalTerms])
            for persona in accepted {
                guard let api = try? UITestAPI.signIn(persona),
                      let version = try? api.call("GET", "/api/v1/terms").json["version"] as? Int else { continue }
                _ = try? api.call("POST", "/api/v1/terms/accept", body: ["version": version])
            }
        }
        let marker = "Studio update \(Int.random(in: 1000...9999))."

        let app = UITestApp.launch(as: "persona_owner")
        openSettings(app)
        openRow("settings.terms", in: app)
        XCTAssertTrue(app.staticTexts["legal.warning"].waitForExistence(timeout: UITestApp.timeout), "no warning on the screen")
        let editor = app.textViews["legal.terms"]
        XCTAssertTrue(editor.waitForExistence(timeout: UITestApp.timeout), "no terms editor")
        // At the very start, so the marker goes in whole whatever the length.
        editor.coordinate(withNormalizedOffset: CGVector(dx: 0.02, dy: 0.02)).tap()
        editor.typeText(marker + " ")
        save("legal.save", in: app)

        let alert = app.alerts["Ask everyone to accept the new terms?"]
        XCTAssertTrue(alert.waitForExistence(timeout: UITestApp.timeout), "saved without asking")
        attachScreenshot("terms-warning")
        alert.buttons["Save and ask everyone"].firstMatch.tap()

        // Yoyo is a member too: the terms stand in front at once.
        let agree = app.buttons["terms.agree"]
        XCTAssertTrue(agree.waitForExistence(timeout: UITestApp.timeout), "Yoyo isn't asked to accept")
        XCTAssertTrue(app.staticTexts["terms.text"].label.contains(marker), "Yoyo sees the old terms")
        UITestOnboarding.waitUntilEnabled(agree)
        agree.tap()
        XCTAssertTrue(app.tabBars.buttons["Settings"].waitForExistence(timeout: UITestApp.timeout), "Yoyo isn't back in")
        app.terminate()

        let kara = UITestApp.launch(as: "persona_l1")
        let karaAgree = kara.buttons["terms.agree"]
        XCTAssertTrue(karaAgree.waitForExistence(timeout: UITestApp.timeout), "Kara isn't asked again")
        let text = kara.staticTexts["terms.text"]
        XCTAssertTrue(text.waitForExistence(timeout: UITestApp.timeout))
        XCTAssertTrue(text.label.contains(marker), "Kara sees the old terms")
        attachScreenshot("kara-reasked")
        UITestOnboarding.waitUntilEnabled(karaAgree)
        karaAgree.tap()
        XCTAssertTrue(kara.tabBars.buttons["Visit"].waitForExistence(timeout: UITestApp.timeout), "Kara isn't back in")
    }

    /// Personas past the terms step and not removed (`GET /api/dev/personas`).
    private static func personasPastTerms() throws -> [String] {
        // The route answers a bare array, which `UITestAPI` doesn't parse.
        var request = URLRequest(url: URL(string: UITestApp.baseURL + "/api/dev/personas")!)
        request.httpMethod = "GET"
        var data: Data?
        let done = XCTestExpectation(description: "personas")
        URLSession.shared.dataTask(with: request) { body, _, _ in
            data = body
            done.fulfill()
        }.resume()
        _ = XCTWaiter.wait(for: [done], timeout: 30)
        let list = try XCTUnwrap(try JSONSerialization.jsonObject(with: XCTUnwrap(data)) as? [[String: Any]])
        return list.compactMap { p in
            guard let id = p["id"] as? String, let stage = p["stage"] as? String,
                  stage != "needs_terms", stage != "removed" else { return nil }
            return id
        }
    }
}
