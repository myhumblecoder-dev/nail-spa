import XCTest

/// "Show address" (ADR 0110, ux-design §4.11): the button appears at 17:00
/// studio time the day before a visit and not a minute earlier, the address
/// shows on a tap, goes when the app goes to the background, and a refusal
/// is one neutral line. The demo account sees a placeholder at any time.
///
/// Moves the server's dev clock and puts it back after every test (ADR 0076).
final class ShowAddressUITests: XCTestCase {
    private let unavailable = "The address isn't available right now. Message Yoyo if you need it."

    override func setUpWithError() throws {
        try super.setUpWithError()
        continueAfterFailure = false
        try resetClock()
        addTeardownBlock { [weak self] in try? self?.resetClock() }
    }

    func testTheButtonOpensAt1700TheDayBeforeAndTheAddressStaysInTheApp() throws {
        let kara = try UITestAPI.signIn("persona_l1")
        // Whatever an earlier test left: one visit, two or more days out, so
        // the day before it is still ahead of the real clock.
        try cancelUpcoming(kara)
        let day = try XCTUnwrap(try bookableDays(kara).first { $0.offset >= 1 }?.date, "no open day from <+2>")
        let visit = try book(kara, date: day)
        let dayBefore = Self.addDays(day, -1)

        // 16:59 the day before: no button, not even a disabled one.
        try moveClock(to: dayBefore, minute: 16 * 60 + 59)
        var app = UITestApp.launch(as: "persona_l1")
        XCTAssertTrue(app.otherElements["appointment.card"].waitForExistence(timeout: UITestApp.timeout), "Visit didn't load")
        XCTAssertFalse(app.buttons["address.show.\(visit)"].exists, "Show address before 17:00")
        attachScreenshot("address-1659-no-button")

        // 17:00: the button, and the address with Yoyo's arrival notes.
        try moveClock(to: dayBefore, minute: 17 * 60)
        let expected = try kara.call("GET", "/api/v1/bookings/\(visit)/address")
        XCTAssertEqual(expected.status, 200)
        let address = try XCTUnwrap(expected.json["address"] as? String)
        app.terminate()
        app = UITestApp.launch(as: "persona_l1")
        let show = app.buttons["address.show.\(visit)"]
        XCTAssertTrue(show.waitForExistence(timeout: UITestApp.timeout), "no Show address at 17:00")
        show.tap()
        let shown = app.descendants(matching: .any)["address.text.\(visit)"]
        XCTAssertTrue(shown.waitForExistence(timeout: UITestApp.timeout), "the address didn't show")
        XCTAssertTrue(shown.label.contains(address), shown.label)
        if let note = expected.json["addressNote"] as? String, !note.isEmpty {
            XCTAssertTrue(shown.label.contains(note), shown.label)
        }
        attachScreenshot("address-1700-shown")

        // To the background and back: forgotten, the button again.
        XCUIDevice.shared.press(.home)
        XCTAssertTrue(app.wait(for: .runningBackground, timeout: UITestApp.timeout) || app.state == .runningBackgroundSuspended)
        app.activate()
        XCTAssertTrue(show.waitForExistence(timeout: UITestApp.timeout), "no Show address after coming back")
        XCTAssertFalse(shown.exists, "the address outlived the background")

        // The window closes while the button is still on screen: the tap is
        // refused, and the line says nothing about why.
        try moveClock(to: dayBefore, minute: 16 * 60 + 59)
        show.tap()
        let line = app.staticTexts[unavailable]
        XCTAssertTrue(line.waitForExistence(timeout: UITestApp.timeout), "no neutral line on a 404")
        XCTAssertFalse(app.staticTexts[address].exists)
        XCTAssertTrue(app.buttons["address.messageOwner.\(visit)"].exists)
        attachScreenshot("address-refused")
    }

    /// The App Review account (owner ruling, ADR 0110): any upcoming booked
    /// visit, at any time of day, and only ever the placeholder.
    func testTheDemoAccountSeesThePlaceholderAtAnyTime() throws {
        let demo = try UITestAPI.signIn("persona_demo")
        try cancelUpcoming(demo)
        let day = try XCTUnwrap(try bookableDays(demo).first { $0.offset >= 3 }?.date, "no open day from <+4>")
        let visit = try book(demo, date: day)
        // Mid-morning, days before the visit: a real client would see nothing.
        try moveClock(to: Self.addDays(day, -3), minute: 10 * 60)

        let app = UITestApp.launch(as: "persona_demo")
        let show = app.buttons["address.show.\(visit)"]
        XCTAssertTrue(show.waitForExistence(timeout: UITestApp.timeout), "no Show address for the demo account")
        show.tap()
        let shown = app.descendants(matching: .any)["address.text.\(visit)"]
        XCTAssertTrue(shown.waitForExistence(timeout: UITestApp.timeout), "the placeholder didn't show")
        XCTAssertTrue(shown.label.contains("1 Sample Street, Springfield"), shown.label)
        XCTAssertFalse(shown.label.contains("Example Lane"), "the demo account saw the real address")
        attachScreenshot("address-demo")
    }

    // MARK: - API setup (the local stack only)

    private func upcoming(_ api: UITestAPI) throws -> [[String: Any]] {
        (try api.call("GET", "/api/v1/bookings").json["upcoming"] as? [[String: Any]]) ?? []
    }

    private func cancelUpcoming(_ api: UITestAPI) throws {
        for visit in try upcoming(api) {
            if let id = visit["id"] as? String { try api.call("DELETE", "/api/v1/bookings/\(id)") }
        }
    }

    /// Bookable dates with their distance from tomorrow (0 = tomorrow).
    private func bookableDays(_ api: UITestAPI) throws -> [(offset: Int, date: String)] {
        let dates = (try api.call("GET", "/api/v1/availability").json["dates"] as? [[String: Any]]) ?? []
        return dates.enumerated().compactMap { index, day in
            guard day["state"] as? String == "bookable", let date = day["date"] as? String else { return nil }
            return (index, date)
        }
    }

    /// A Gel manicure at 10:00; returns the booking's id.
    private func book(_ api: UITestAPI, date: String) throws -> String {
        let reply = try api.call("POST", "/api/v1/bookings", body: ["serviceId": "svc_gel", "date": date, "startMinute": 600])
        XCTAssertEqual(reply.status, 201, "booking \(date): \(reply.json)")
        let booking = try XCTUnwrap(reply.json["booking"] as? [String: Any])
        return try XCTUnwrap(booking["id"] as? String)
    }

    /// `minute` after midnight on `date`, in the studio's zone.
    private func moveClock(to date: String, minute: Int) throws {
        let studio = try UITestAPI.signIn("persona_l1").call("GET", "/api/v1/studio").json
        let zone = try XCTUnwrap(TimeZone(identifier: try XCTUnwrap(studio["timezone"] as? String)))
        let offset = zone.secondsFromGMT(for: Self.gmt.date(from: date)!.addingTimeInterval(Double(minute) * 60))
        let sign = offset < 0 ? "-" : "+"
        let stamp = String(
            format: "%@T%02d:%02d:00%@%02d:%02d", date, minute / 60, minute % 60, sign, abs(offset) / 3600, abs(offset) % 3600 / 60
        )
        let reply = try UITestAPI.anonymous("POST", "/api/dev/clock", body: ["now": stamp])
        XCTAssertEqual(reply.status, 200, "clock \(stamp): \(reply.json)")
    }

    private func resetClock() throws {
        try UITestAPI.anonymous("POST", "/api/dev/clock", body: ["reset": true])
    }

    private static func addDays(_ date: String, _ days: Int) -> String {
        gmt.string(from: gmt.date(from: date)!.addingTimeInterval(Double(days) * 86_400))
    }

    // Studio dates are plain calendar dates: in GMT they keep their day.
    private static let gmt: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = TimeZone(secondsFromGMT: 0)
        f.dateFormat = "yyyy-MM-dd"
        return f
    }()
}
