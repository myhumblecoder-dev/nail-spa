import XCTest

/// Owner Today and Calendar against the local stack (epics S9.6), the end of
/// the first vertical slice: a client books, Yoyo sees it and keeps the book.
///
/// Setup goes through the API, not the client UI: Kara cancels her seeded
/// visit and books with her own session (`POST /api/dev/signin`), and the
/// owner actions that need a visit in the past move the server's dev clock
/// (`POST /api/dev/clock`), which every test resets. Each test books its own
/// visit on the first free day from <+3>, so the tests don't depend on order
/// or on what an earlier run left (ADR 0076: seeded, never reset).
final class OwnerCalendarUITests: XCTestCase {
    private let timeout: TimeInterval = 20

    private var baseURL: String {
        ProcessInfo.processInfo.environment["NAILSPA_API_BASE_URL"] ?? "http://localhost:3000"
    }

    override func setUpWithError() throws {
        try super.setUpWithError()
        continueAfterFailure = false
        try resetClock()
        addTeardownBlock { [weak self] in try? self?.resetClock() }
    }

    // MARK: - Scenarios

    /// "Owner sees the client's booking (slice)".
    func testOwnerSeesKarasNewBookingOnTheCalendar() throws {
        let today = try studioToday()
        let booked = try bookAsKara(from: Dates.adding(3, to: today))

        let app = launchAsOwner()
        openCalendar(app, month: Dates.month(booked.date), from: Dates.month(today))

        // The month agenda lists the visit; the day opens on a tap.
        let row = app.buttons["agenda.\(booked.date)"]
        XCTAssertTrue(row.waitForExistence(timeout: timeout), "no agenda row for \(booked.date)")
        XCTAssertTrue(row.label.contains("Kara Lee · 10:30am · Gel manicure · $45"), row.label)

        app.buttons["day.\(booked.date)"].tap()
        let card = app.descendants(matching: .any)["booking.card"]
        XCTAssertTrue(card.waitForExistence(timeout: timeout))
        XCTAssertTrue(card.label.hasPrefix("Kara Lee, "), card.label)
        XCTAssertTrue(card.label.contains("10:30 AM, Gel manicure, 45 dollars, Booked"), card.label)
        // Booked and in the future: cancel only, and the day can't be closed.
        XCTAssertTrue(app.buttons["action.cancel"].exists)
        XCTAssertFalse(app.buttons["action.complete"].exists)
        XCTAssertTrue(app.staticTexts["Cancel the booking first to close this day."].exists)
    }

    /// "Owner marks completed, paid": the visit is yesterday by the dev clock.
    func testOwnerMarksAPastVisitCompletedThenPaid() throws {
        let today = try studioToday()
        let booked = try bookAsKara(from: Dates.adding(3, to: today))
        let serverToday = try moveClock(toTheDayAfter: booked.date, from: today)

        let app = launchAsOwner()
        openDay(app, booked.date, today: serverToday)

        let card = app.descendants(matching: .any)["booking.card"]
        XCTAssertTrue(card.waitForExistence(timeout: timeout))
        XCTAssertTrue(card.label.hasSuffix("Booked, Unpaid"), card.label)
        // Past and unmarked: completed or missed, never cancelled (ADR 0083).
        XCTAssertFalse(app.buttons["action.cancel"].exists)

        app.buttons["action.complete"].tap()
        waitForLabel(card, suffix: "Completed, Unpaid")
        app.buttons["action.paid"].tap()
        waitForLabel(card, suffix: "Completed, Paid")
        XCTAssertTrue(app.buttons["action.unpaid"].exists)
    }

    /// No-show, then the one undo: "Undo no-show" completes it (ADR 0083).
    func testOwnerMarksANoShowAndUndoesIt() throws {
        let today = try studioToday()
        let booked = try bookAsKara(from: Dates.adding(3, to: today))
        let serverToday = try moveClock(toTheDayAfter: booked.date, from: today)

        let app = launchAsOwner()
        openDay(app, booked.date, today: serverToday)

        let card = app.descendants(matching: .any)["booking.card"]
        XCTAssertTrue(card.waitForExistence(timeout: timeout))
        app.buttons["action.no_show"].tap()
        waitForLabel(card, suffix: "No-show")
        XCTAssertEqual(app.buttons["action.complete"].label, "Undo no-show")
        app.buttons["action.complete"].tap()
        waitForLabel(card, suffix: "Completed, Unpaid")
    }

    /// "Close a day": an empty day closes and reopens.
    func testOwnerClosesAndReopensAnEmptyDay() throws {
        let today = try studioToday()
        let owner = try signIn("persona_owner")
        // Ten days out and reopened first, so an earlier run can't leave it closed.
        let date = try firstEmptyDay(from: Dates.adding(10, to: today), owner: owner)
        _ = try call("DELETE", "/api/v1/owner/closed-days/\(date)", token: owner)
        addTeardownBlock { [weak self] in _ = try? self?.call("DELETE", "/api/v1/owner/closed-days/\(date)", token: owner) }

        let app = launchAsOwner()
        openDay(app, date, today: today)

        let close = app.buttons["day.close"]
        XCTAssertTrue(close.waitForExistence(timeout: timeout))
        close.tap()
        XCTAssertTrue(app.descendants(matching: .any)["day.closed"].waitForExistence(timeout: timeout))
        let reopen = app.buttons["day.reopen"]
        XCTAssertTrue(reopen.waitForExistence(timeout: timeout))
        reopen.tap()
        XCTAssertTrue(app.buttons["day.close"].waitForExistence(timeout: timeout))
    }

    /// Closing a 3-day range closes exactly those 3 studio dates, whatever
    /// zone the phone is in: the picker shows days in the phone's zone, the
    /// studio's dates are strings (review of #102).
    /// Also: a day in the range that is already off keeps its note.
    func testClosingARangeClosesExactlyThoseDatesInTokyo() throws {
        try closeThreeDays(phoneZone: "Asia/Tokyo", middleAlreadyClosedWithNote: "Away")
    }

    func testClosingARangeClosesExactlyThoseDatesInLosAngeles() throws {
        try closeThreeDays(phoneZone: "America/Los_Angeles")
    }

    private func closeThreeDays(phoneZone: String, middleAlreadyClosedWithNote note: String? = nil) throws {
        let today = try studioToday()
        let owner = try signIn("persona_owner")
        let start = try threeOpenDays(from: Dates.adding(10, to: today), owner: owner)
        let middle = Dates.adding(1, to: start)
        let through = Dates.adding(2, to: start)
        let window = (Dates.adding(-2, to: start), Dates.adding(4, to: start))
        let before = try closedDays(window, owner: owner)
        if let note {
            _ = try call("PUT", "/api/v1/owner/closed-days/\(middle)", token: owner, body: ["note": note])
            addTeardownBlock { [weak self] in _ = try? self?.call("DELETE", "/api/v1/owner/closed-days/\(middle)", token: owner) }
        }
        addTeardownBlock { [weak self] in
            guard let self, let after = try? self.closedDays(window, owner: owner) else { return }
            for date in after.subtracting(before) {
                _ = try? self.call("DELETE", "/api/v1/owner/closed-days/\(date)", token: owner)
            }
        }

        let app = XCUIApplication()
        app.launchArguments = ["-UITestPersona", "persona_owner", "-APIBaseURL", baseURL] + UITestApp.allowNotifications
        // TZ sets the app's TimeZone.current, as the phone's own zone would.
        app.launchEnvironment["TZ"] = phoneZone
        app.launch()
        openDay(app, start, today: today)

        let range = app.buttons["day.closeRange"]
        XCTAssertTrue(range.waitForExistence(timeout: timeout))
        range.tap()
        // The graphical picker's day buttons are labelled like "Sunday, December 13".
        let day = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", Dates.monthDay(through))).firstMatch
        XCTAssertTrue(day.waitForExistence(timeout: timeout), "no picker button for \(through)")
        day.tap()
        app.buttons["range.confirm"].tap()
        XCTAssertTrue(app.staticTexts["day.notice"].waitForExistence(timeout: timeout))

        let after = try closedDays(window, owner: owner)
        XCTAssertEqual(after.subtracting(before), [start, middle, through], "phone in \(phoneZone)")
        if let note {
            let reply = try call("GET", "/api/v1/owner/calendar?from=\(middle)&to=\(middle)", token: owner)
            let day = ((reply["days"] as? [[String: Any]]) ?? []).first
            XCTAssertEqual(day?["closedNote"] as? String, note, "the day already off kept its note")
        }
    }

    /// Three days in a row, all open with no visit, inside one month (the
    /// picker opens on the first one's month) and on the 10th or later
    /// (so "December 1" can't match "December 13").
    private func threeOpenDays(from: String, owner: String) throws -> String {
        let to = Dates.adding(40, to: from)
        let reply = try call("GET", "/api/v1/owner/calendar?from=\(from)&to=\(to)", token: owner)
        let days = (reply["days"] as? [[String: Any]]) ?? []
        let open = Set(days.filter { $0["booking"] == nil && ($0["closed"] as? Bool) == false }.compactMap { $0["date"] as? String })
        var start = from
        while start < to {
            let run = [start, Dates.adding(1, to: start), Dates.adding(2, to: start)]
            let sameMonth = Dates.month(run[0]) == Dates.month(run[2])
            if sameMonth, Int(run[0].suffix(2))! >= 10, run.allSatisfy(open.contains) { return start }
            start = Dates.adding(1, to: start)
        }
        throw Failure("no three open days from \(from)")
    }

    private func closedDays(_ window: (String, String), owner: String) throws -> Set<String> {
        let reply = try call("GET", "/api/v1/owner/calendar?from=\(window.0)&to=\(window.1)", token: owner)
        let days = (reply["days"] as? [[String: Any]]) ?? []
        return Set(days.filter { ($0["closed"] as? Bool) == true }.compactMap { $0["date"] as? String })
    }

    /// Today loads with "Needs you": the seed leaves Mia's last-week visit unpaid.
    func testTodayShowsWhatNeedsYou() throws {
        let app = launchAsOwner()
        XCTAssertTrue(app.staticTexts["Needs you"].waitForExistence(timeout: timeout))
        XCTAssertTrue(app.staticTexts["Today's client"].exists)
        XCTAssertTrue(app.staticTexts["Tomorrow"].exists)
    }

    // MARK: - App

    private func launchAsOwner() -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-UITestPersona", "persona_owner", "-APIBaseURL", baseURL] + UITestApp.allowNotifications
        app.launch()
        return app
    }

    private func openCalendar(_ app: XCUIApplication, month: String, from current: String) {
        let tab = app.tabBars.buttons["Calendar"]
        XCTAssertTrue(tab.waitForExistence(timeout: timeout))
        tab.tap()
        let step = month > current ? "calendar.nextMonth" : "calendar.previousMonth"
        var shown = current
        while shown != month {
            let button = app.buttons[step]
            XCTAssertTrue(button.waitForExistence(timeout: timeout))
            button.tap()
            shown = Dates.addingMonths(month > current ? 1 : -1, to: shown)
        }
    }

    private func openDay(_ app: XCUIApplication, _ date: String, today: String) {
        openCalendar(app, month: Dates.month(date), from: Dates.month(today))
        let cell = app.buttons["day.\(date)"]
        XCTAssertTrue(cell.waitForExistence(timeout: timeout), "no cell for \(date)")
        cell.tap()
    }

    private func waitForLabel(_ element: XCUIElement, suffix: String, file: StaticString = #filePath, line: UInt = #line) {
        let done = expectation(for: NSPredicate(format: "label ENDSWITH %@", suffix), evaluatedWith: element)
        if XCTWaiter.wait(for: [done], timeout: timeout) != .completed {
            XCTFail("label \"\(element.label)\" never ended with \"\(suffix)\"", file: file, line: line)
        }
    }

    // MARK: - API setup (dev routes: the local stack only)

    private struct Booked { let id: String; let date: String }

    private func signIn(_ persona: String) throws -> String {
        let reply = try call("POST", "/api/dev/signin", body: ["persona": persona])
        return try XCTUnwrap(reply["token"] as? String)
    }

    private func studioToday() throws -> String {
        let reply = try call("GET", "/api/v1/owner/today", token: try signIn("persona_owner"))
        return try XCTUnwrap(reply["date"] as? String)
    }

    /// Kara cancels whatever she has booked (her seeded visit tomorrow, or an
    /// earlier test's), then books Gel manicure at 10:30 on the first day
    /// from `from` that takes it.
    private func bookAsKara(from: String) throws -> Booked {
        let kara = try signIn("persona_l1")
        let list = try call("GET", "/api/v1/bookings", token: kara)
        for visit in (list["upcoming"] as? [[String: Any]]) ?? [] {
            if let id = visit["id"] as? String { _ = try call("DELETE", "/api/v1/bookings/\(id)", token: kara, allowFailure: true) }
        }
        var date = from
        for _ in 0..<14 {
            let reply = try call("POST", "/api/v1/bookings", token: kara,
                                 body: ["serviceId": "svc_gel", "date": date, "startMinute": 630], allowFailure: true)
            if let booking = reply["booking"] as? [String: Any], let id = booking["id"] as? String {
                return Booked(id: id, date: date)
            }
            date = Dates.adding(1, to: date)
        }
        throw Failure("Kara couldn't book any day from \(from)")
    }

    private func firstEmptyDay(from: String, owner: String) throws -> String {
        let to = Dates.adding(14, to: from)
        let reply = try call("GET", "/api/v1/owner/calendar?from=\(from)&to=\(to)", token: owner)
        let days = (reply["days"] as? [[String: Any]]) ?? []
        guard let day = days.first(where: { $0["booking"] == nil })?["date"] as? String else {
            throw Failure("no empty day from \(from)")
        }
        return day
    }

    /// Moves the server's clock to noon on the day after `date` in the
    /// studio's zone (from `/studio`, so a different seeded zone still
    /// lands on that day), making the visit yesterday. Returns the server's
    /// new today.
    private func moveClock(toTheDayAfter date: String, from today: String) throws -> String {
        let target = Dates.adding(1, to: date)
        let studio = try call("GET", "/api/v1/studio", token: try signIn("persona_owner"))
        let zone = try XCTUnwrap(TimeZone(identifier: try XCTUnwrap(studio["timezone"] as? String)))
        let noon = Dates.formatter.date(from: target)!.addingTimeInterval(12 * 3600)
        let offset = zone.secondsFromGMT(for: noon)
        let sign = offset < 0 ? "-" : "+"
        let stamp = String(format: "%@T12:00:00%@%02d:%02d", target, sign, abs(offset) / 3600, abs(offset) % 3600 / 60)
        _ = try call("POST", "/api/dev/clock", body: ["now": stamp])
        let serverToday = try studioToday()
        XCTAssertEqual(serverToday, target)
        return serverToday
    }

    private func resetClock() throws {
        _ = try call("POST", "/api/dev/clock", body: ["reset": true])
    }

    @discardableResult
    private func call(
        _ method: String, _ path: String, token: String? = nil, body: [String: Any]? = nil, allowFailure: Bool = false
    ) throws -> [String: Any] {
        var request = URLRequest(url: URL(string: baseURL + path)!)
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
        if !allowFailure && !(200..<300).contains(status) {
            throw Failure("\(method) \(path) → \(status) \(json)")
        }
        return json
    }

    private struct Failure: Error, CustomStringConvertible {
        let description: String
        init(_ description: String) { self.description = description }
    }
}

/// Calendar-day arithmetic on "YYYY-MM-DD" strings, pinned to GMT so no DST
/// change skips a day (the app's `StudioDates` does the same; a UI-test target
/// can't import the app).
private enum Dates {
    static let calendar: Calendar = {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = TimeZone(secondsFromGMT: 0)!
        return c
    }()

    static let formatter: DateFormatter = {
        let f = DateFormatter()
        f.calendar = calendar
        f.timeZone = calendar.timeZone
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd"
        return f
    }()

    static func adding(_ days: Int, to date: String) -> String {
        formatter.string(from: calendar.date(byAdding: .day, value: days, to: formatter.date(from: date)!)!)
    }

    static func month(_ date: String) -> String { String(date.prefix(7)) }

    /// "2026-12-13" → "December 13", as the graphical picker's labels read.
    static func monthDay(_ date: String) -> String {
        let f = DateFormatter()
        f.calendar = calendar
        f.timeZone = calendar.timeZone
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "MMMM d"
        return f.string(from: formatter.date(from: date)!)
    }

    static func addingMonths(_ months: Int, to month: String) -> String {
        let first = formatter.date(from: month + "-01")!
        return self.month(formatter.string(from: calendar.date(byAdding: .month, value: months, to: first)!))
    }
}
