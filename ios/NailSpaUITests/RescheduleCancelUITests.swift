import XCTest

/// Change, cancel, same day and the pay card on My appointment (epics S9.7,
/// ux-design §4.5, §4.9).
///
/// Starts from the seeded state (`scripts/ios-test.sh ui`) and sets up the
/// rest through the API with the persona's own session; the same-day test
/// moves the server's dev clock and every test puts it back (ADR 0076).
final class RescheduleCancelUITests: XCTestCase {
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

    private func launch(as persona: String) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-UITestPersona", persona, "-APIBaseURL", baseURL] + UITestApp.allowNotifications
        app.launch()
        return app
    }

    // MARK: - Scenarios

    /// "Client reschedules and cancels (smoke)": Kara's visit tomorrow moves
    /// to <+5> at 11:00, then she cancels it.
    func testClientReschedulesAndCancels() throws {
        let kara = try signIn("persona_l1")
        try cancelUpcoming(kara)
        let tomorrow = try bookableDays(kara).first { $0.offset == 0 }?.date
        try book(kara, date: try XCTUnwrap(tomorrow, "tomorrow isn't bookable"), minute: 600)
        let target = try XCTUnwrap(try bookableDays(kara).first { $0.offset >= 4 }?.date, "no open day from <+5>")

        let app = launch(as: "persona_l1")
        XCTAssertTrue(app.buttons["visit.change"].waitForExistence(timeout: timeout), "no Change on the card")
        XCTAssertTrue(app.buttons["visit.cancel"].exists, "no Cancel visit on the card")
        attachScreenshot("Visit card with Change and Cancel")
        tap(app.buttons["visit.change"])
        pickDay(target, in: app)
        tap(app.buttons["time.660"])
        let move = app.buttons["book.submit"]
        XCTAssertEqual(move.label, "Move my visit")
        tap(move)

        let moved = "All set — see you \(Self.shortDate(target)) at 11:00am."
        XCTAssertTrue(app.staticTexts[moved].waitForExistence(timeout: timeout), "no \"\(moved)\"")
        XCTAssertTrue(app.buttons["book.addToCalendar"].exists, "no Add to Calendar on the booked screen")
        tap(app.buttons["book.done"])

        let card = app.otherElements["appointment.card"]
        XCTAssertTrue(card.waitForExistence(timeout: timeout))
        XCTAssertTrue(card.label.contains("at 11:00 AM, Gel manicure"), card.label)

        tap(app.buttons["visit.cancel"])
        let question = "Cancel your visit on \(Self.shortDate(target)) at 11:00am?"
        let alert = app.alerts[question]
        XCTAssertTrue(alert.waitForExistence(timeout: timeout), "no \"\(question)\"")
        XCTAssertTrue(alert.buttons["Keep it"].exists)
        attachScreenshot("Cancel dialog")
        alert.buttons["Cancel visit"].tap()

        let cancelled = app.staticTexts["Your visit is cancelled. Book again anytime."]
        XCTAssertTrue(cancelled.waitForExistence(timeout: timeout), "no cancelled confirmation")
        XCTAssertTrue(app.buttons["visit.book"].exists, "no Book a visit after cancelling")
        XCTAssertTrue(try upcoming(kara).isEmpty, "the server still has an upcoming visit")
    }

    /// "Same-day visit (ADR 0007)": on the visit day Change and Cancel give
    /// way to a message to Yoyo.
    func testOnTheVisitDayChangeAndCancelAreReplacedByMessageYoyo() throws {
        let kara = try signIn("persona_l1")
        try cancelUpcoming(kara)
        let day = try XCTUnwrap(try bookableDays(kara).first { $0.offset >= 2 }?.date)
        try book(kara, date: day, minute: 630)
        try moveClock(to: day, hour: 8)

        let app = launch(as: "persona_l1")
        let note = app.staticTexts["It's your visit day, so please message Yoyo to change it."]
        XCTAssertTrue(note.waitForExistence(timeout: timeout), "no same-day message")
        XCTAssertTrue(app.buttons["visit.messageOwner"].exists)
        XCTAssertFalse(app.buttons["visit.change"].exists)
        XCTAssertFalse(app.buttons["visit.cancel"].exists)
    }

    /// "Pay link after the visit": Mia's seeded visit last week is
    /// completed and unpaid. The link itself is VenmoLinkTests'.
    func testPayCardAfterTheVisitAndPastVisits() throws {
        let app = launch(as: "persona_l2")
        let thanks = app.staticTexts["Thanks for coming in! Total $55."]
        XCTAssertTrue(thanks.waitForExistence(timeout: timeout), "no pay card")
        XCTAssertTrue(app.buttons["Pay Yoyo on Venmo"].exists)
        attachScreenshot("Pay card")

        let past = app.descendants(matching: .any)["past.bk_mia_last_week"]
        if !past.waitForExistence(timeout: 5) { app.swipeUp() }
        XCTAssertTrue(past.waitForExistence(timeout: timeout), "no past visits list")
        XCTAssertTrue(past.label.hasSuffix("Spa pedicure, 55 dollars, Unpaid"), past.label)
        XCTAssertTrue(app.descendants(matching: .any)["past.bk_mia_no_show_1"].label.hasSuffix("Missed"))
        attachScreenshot("Past visits")
    }

    // MARK: - Steps

    private func tap(_ element: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(element.waitForExistence(timeout: timeout), "missing \(element)", file: file, line: line)
        element.tap()
    }

    /// The day may be on the next month's page.
    private func pickDay(_ date: String, in app: XCUIApplication) {
        let cell = app.buttons["day.\(date)"]
        if !cell.waitForExistence(timeout: 5) { tap(app.buttons["calendar.next"]) }
        tap(cell)
    }

    // Studio dates are plain calendar dates: formatted in GMT they keep their day.
    private static func shortDate(_ date: String) -> String {
        let print = DateFormatter()
        print.locale = Locale(identifier: "en_US_POSIX")
        print.timeZone = TimeZone(secondsFromGMT: 0)
        print.dateFormat = "EEE d MMM"
        return print.string(from: gmt.date(from: date)!)
    }

    private static let gmt: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = TimeZone(secondsFromGMT: 0)
        f.dateFormat = "yyyy-MM-dd"
        return f
    }()

    // MARK: - API setup (persona sign-in and the dev clock: the local stack only)

    private func signIn(_ persona: String) throws -> String {
        try XCTUnwrap(try call("POST", "/api/dev/signin", body: ["persona": persona])["token"] as? String)
    }

    private func upcoming(_ token: String) throws -> [[String: Any]] {
        (try call("GET", "/api/v1/bookings", token: token)["upcoming"] as? [[String: Any]]) ?? []
    }

    private func cancelUpcoming(_ token: String) throws {
        for visit in try upcoming(token) {
            if let id = visit["id"] as? String { try call("DELETE", "/api/v1/bookings/\(id)", token: token) }
        }
    }

    /// Bookable dates with their distance from tomorrow (0 = tomorrow).
    private func bookableDays(_ token: String) throws -> [(offset: Int, date: String)] {
        let dates = (try call("GET", "/api/v1/availability", token: token)["dates"] as? [[String: Any]]) ?? []
        return dates.enumerated().compactMap { index, day in
            guard day["state"] as? String == "bookable", let date = day["date"] as? String else { return nil }
            return (index, date)
        }
    }

    private func book(_ token: String, date: String, minute: Int) throws {
        try call("POST", "/api/v1/bookings", token: token, body: ["serviceId": "svc_gel", "date": date, "startMinute": minute])
    }

    /// `hour`:00 on `date` in the studio's zone.
    private func moveClock(to date: String, hour: Int) throws {
        let studio = try call("GET", "/api/v1/studio", token: try signIn("persona_l1"))
        let zone = try XCTUnwrap(TimeZone(identifier: try XCTUnwrap(studio["timezone"] as? String)))
        let offset = zone.secondsFromGMT(for: Self.gmt.date(from: date)!.addingTimeInterval(Double(hour) * 3600))
        let sign = offset < 0 ? "-" : "+"
        let stamp = String(format: "%@T%02d:00:00%@%02d:%02d", date, hour, sign, abs(offset) / 3600, abs(offset) % 3600 / 60)
        try call("POST", "/api/dev/clock", body: ["now": stamp])
    }

    private func resetClock() throws {
        try call("POST", "/api/dev/clock", body: ["reset": true])
    }

    @discardableResult
    private func call(_ method: String, _ path: String, token: String? = nil, body: [String: Any]? = nil) throws -> [String: Any] {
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
        guard (200..<300).contains(status) else { throw Failure("\(method) \(path) → \(status) \(json)") }
        return json
    }

    private struct Failure: Error, CustomStringConvertible {
        let description: String
        init(_ description: String) { self.description = description }
    }
}
