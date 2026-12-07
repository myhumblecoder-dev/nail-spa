import XCTest

/// The client half of the first vertical slice (epics S9.5): book a visit
/// and see it on My appointment.
///
/// Starts from the seeded state (`scripts/ios-test.sh ui` seeds it) and
/// prepares anything else through the public API with the persona's own
/// token, like the app would: no dev-only endpoint beyond persona sign-in.
final class BookingUITests: XCTestCase {
    private let timeout: TimeInterval = 20

    private var baseURL: URL {
        URL(string: ProcessInfo.processInfo.environment["NAILSPA_API_BASE_URL"] ?? "http://localhost:3000")!
    }

    override func setUp() {
        super.setUp()
        continueAfterFailure = false
    }

    private func launch(as persona: String) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-UITestPersona", persona, "-APIBaseURL", baseURL.absoluteString] + UITestApp.allowNotifications
        app.launch()
        return app
    }

    // MARK: - Scenarios

    /// Kara's seeded tomorrow visit is cancelled first (one visit at a time),
    /// then she books <+3> at 10:30 for a Gel manicure.
    func testClientBooksAVisitAndSeesItOnMyAppointment() throws {
        let api = try API(baseURL: baseURL, persona: "persona_l1")
        try api.cancelUpcoming()
        let day = try api.openDay(atLeast: 3)

        let app = launch(as: "persona_l1")
        let book = app.buttons["visit.book"]
        XCTAssertTrue(book.waitForExistence(timeout: timeout), "no empty state with Book a visit")
        book.tap()

        pickDay(day, in: app)
        tap(app.buttons["time.630"])
        chooseService("Gel manicure, 45 dollars, 60 minutes", in: app)
        tap(app.buttons["book.submit"])

        let confirmation = "You're booked! See you \(Self.shortDate(day)) at 10:30am."
        XCTAssertTrue(app.staticTexts[confirmation].waitForExistence(timeout: timeout), "no \"\(confirmation)\"")
        tap(app.buttons["book.done"])

        let card = app.otherElements["appointment.card"]
        XCTAssertTrue(card.waitForExistence(timeout: timeout), "My appointment shows no visit")
        XCTAssertTrue(card.label.contains("at 10:30 AM, Gel manicure, 45 dollars"), card.label)
    }

    /// A start where only 60-minute services fit: the 90-minute full set is
    /// listed but disabled, with the reason (ux §4.4). Shown through Change,
    /// which opens the same sheet for a client who already has a visit.
    func testLongerServicesAreDisabledForALateStart() throws {
        let api = try API(baseURL: baseURL, persona: "persona_l1")
        if try api.upcoming().isEmpty {
            try api.book(serviceId: "svc_gel", date: try api.openDay(atLeast: 4), startMinute: 600)
        }
        let day = try api.openDay(atLeast: 5)
        let late = try XCTUnwrap(
            try api.starts(on: day).first { !$0.serviceIds.contains("svc_fullset") && $0.serviceIds.contains("svc_gel") },
            "no start where the gel fits but the full set doesn't"
        )

        let app = launch(as: "persona_l1")
        tap(app.buttons["visit.change"])

        pickDay(day, in: app)
        tap(app.buttons["time.\(late.minute)"])
        tap(app.buttons["book.service"])
        // Menu items carry their VoiceOver label (ux §7); the visible text
        // adds "(too long for 1:00pm)".
        let fullSet = app.buttons["Gel full set, 75 dollars, 90 minutes, too long for this start time"]
        XCTAssertTrue(fullSet.waitForExistence(timeout: timeout), "no disabled full set in the menu")
        XCTAssertFalse(fullSet.isEnabled, "the full set should be disabled at \(late.minute)")
        XCTAssertTrue(app.buttons["Gel manicure, 45 dollars, 60 minutes"].isEnabled)
    }

    /// Mia is paused (two no-shows): My appointment says so up front, in the
    /// server's words (#38 owner ruling), and Book shows the same instead of
    /// a calendar she can't book from.
    func testAPausedClientIsToldUpFrontAndOnBook() throws {
        let app = launch(as: "persona_l2")
        let paused = app.staticTexts["paused.message"].firstMatch
        XCTAssertTrue(paused.waitForExistence(timeout: timeout), "no paused notice on My appointment")
        XCTAssertTrue(paused.label.hasPrefix("Booking is paused on your account."), paused.label)

        tap(app.buttons["visit.bookToolbar"])
        XCTAssertTrue(app.buttons["book.close"].waitForExistence(timeout: timeout), "Book didn't open")
        XCTAssertTrue(app.staticTexts["paused.message"].firstMatch.exists, "no paused state on Book")
        XCTAssertFalse(app.buttons["book.submit"].exists, "a paused client gets no Book button")
    }

    /// One visit at a time (ux §5): Book shows the visit she already has.
    func testAlreadyBookedSeesOneVisitAtATime() throws {
        let api = try API(baseURL: baseURL, persona: "persona_l1")
        // Seeded with tomorrow's visit; the booking test cancels it and books
        // another. Make sure there is one whatever ran before.
        if try api.upcoming().isEmpty {
            try api.book(serviceId: "svc_gel", date: try api.openDay(atLeast: 4), startMinute: 600)
        }

        let app = launch(as: "persona_l1")
        tap(app.buttons["visit.bookToolbar"])
        XCTAssertTrue(app.staticTexts["You can have one visit booked at a time."].waitForExistence(timeout: timeout))
        XCTAssertTrue(app.buttons["Change my visit"].exists)
    }

    // MARK: - Steps

    private func tap(_ element: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(element.waitForExistence(timeout: timeout), "missing \(element)", file: file, line: line)
        element.tap()
    }

    /// The day may be on next month's page.
    private func pickDay(_ date: String, in app: XCUIApplication) {
        let cell = app.buttons["day.\(date)"]
        if !cell.waitForExistence(timeout: 5) {
            tap(app.buttons["calendar.next"])
        }
        tap(cell)
    }

    private func chooseService(_ label: String, in app: XCUIApplication) {
        tap(app.buttons["book.service"])
        tap(app.buttons[label])
    }

    // Studio dates are plain calendar dates: formatted in GMT they keep their day.
    private static func shortDate(_ date: String) -> String {
        let parse = DateFormatter()
        parse.locale = Locale(identifier: "en_US_POSIX")
        parse.timeZone = TimeZone(secondsFromGMT: 0)
        parse.dateFormat = "yyyy-MM-dd"
        let print = DateFormatter()
        print.locale = Locale(identifier: "en_US_POSIX")
        print.timeZone = TimeZone(secondsFromGMT: 0)
        print.dateFormat = "EEE d MMM"
        return print.string(from: parse.date(from: date)!)
    }
}

/// The public API as the persona, for setup that isn't what the test is about.
private struct API {
    struct Booking: Decodable { let id: String; let canChange: Bool }
    struct Bookings: Decodable { let upcoming: [Booking] }
    struct Day: Decodable { let date: String; let state: String }
    struct Days: Decodable { let dates: [Day] }
    struct Start: Decodable { let minute: Int; let serviceIds: [String] }
    struct Starts: Decodable { let starts: [Start] }
    struct Token: Decodable { let token: String }

    let baseURL: URL
    let token: String

    init(baseURL: URL, persona: String) throws {
        self.baseURL = baseURL
        // Persona sign-in is the existing Debug-only route the app uses too.
        let body = try JSONSerialization.data(withJSONObject: ["persona": persona])
        let reply: Token = try Self.call(baseURL, "/api/dev/signin", method: "POST", body: body, token: nil)
        token = reply.token
    }

    func upcoming() throws -> [Booking] {
        let list: Bookings = try Self.call(baseURL, "/api/v1/bookings", token: token)
        return list.upcoming
    }

    func cancelUpcoming() throws {
        for booking in try upcoming() where booking.canChange {
            struct Cancelled: Decodable {}
            let _: Cancelled = try Self.call(baseURL, "/api/v1/bookings/\(booking.id)", method: "DELETE", token: token)
        }
    }

    func book(serviceId: String, date: String, startMinute: Int) throws {
        struct Booked: Decodable {}
        let body = try JSONSerialization.data(withJSONObject: [
            "serviceId": serviceId, "date": date, "startMinute": startMinute,
        ] as [String: Any])
        let _: Booked = try Self.call(baseURL, "/api/v1/bookings", method: "POST", body: body, token: token)
    }

    /// The first bookable date at least `offset` days out (dates[0] is tomorrow).
    func openDay(atLeast offset: Int) throws -> String {
        let days: Days = try Self.call(baseURL, "/api/v1/availability", token: token)
        guard let day = days.dates.dropFirst(offset - 1).first(where: { $0.state == "bookable" }) else {
            throw XCTSkip("no open day \(offset)+ days out in the seeded window")
        }
        return day.date
    }

    func starts(on date: String) throws -> [Start] {
        let reply: Starts = try Self.call(baseURL, "/api/v1/availability/\(date)", token: token)
        return reply.starts
    }

    private static func call<T: Decodable>(
        _ base: URL, _ path: String, method: String = "GET", body: Data? = nil, token: String?
    ) throws -> T {
        var request = URLRequest(url: URL(string: path, relativeTo: base)!)
        request.httpMethod = method
        request.httpBody = body
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }

        var result: Result<(Data, Int), Error>?
        let done = DispatchSemaphore(value: 0)
        URLSession.shared.dataTask(with: request) { data, response, error in
            if let error { result = .failure(error) } else {
                result = .success((data ?? Data(), (response as? HTTPURLResponse)?.statusCode ?? 0))
            }
            done.signal()
        }.resume()
        done.wait()

        let (data, status) = try result!.get()
        guard (200..<300).contains(status) else {
            throw NSError(domain: "API", code: status, userInfo: [
                NSLocalizedDescriptionKey: "\(method) \(path) → \(status): \(String(decoding: data, as: UTF8.self))",
            ])
        }
        return try JSONDecoder().decode(T.self, from: data)
    }
}
