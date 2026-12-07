import EventKit
import XCTest
@testable import NailSpa

/// Change, cancel, past visits and the paused notice (S9.7, ux-design §4.5):
/// the calls the app makes and what the screens' models do with the answers.
@MainActor
final class ChangeCancelTests: XCTestCase {
    private let routes = StubRoutes()
    private var api: APIClient!
    private let calendar = StudioCalendar(timeZone: "America/Los_Angeles")

    private let studioJSON = """
    {"studioName":"Yoyo's","ownerName":"Yoyo","timezone":"America/Los_Angeles","dayStartMinute":540,
     "dayEndMinute":840,"slotStepMinutes":30,"bookingWindowDays":28,"venmoHandle":"yoyo-nails"}
    """
    private let menuJSON = """
    {"services":[{"id":"svc_gel","name":"Gel manicure","priceCents":4500,"durationMinutes":60},
                 {"id":"svc_polish","name":"Classic manicure","priceCents":3000,"durationMinutes":45}]}
    """
    private static func bookingJSON(
        id: String = "bk_1", date: String = "2025-12-04", minute: Int = 630, status: String = "BOOKED",
        canChange: Bool = true
    ) -> String {
        """
        {"id":"\(id)","date":"\(date)","startMinute":\(minute),"serviceName":"Gel manicure","durationMinutes":60,
         "priceCents":4500,"status":"\(status)","paid":false,"canPay":false,"canChange":\(canChange)}
        """
    }
    private let current = Booking(
        id: "bk_1", date: "2025-12-04", startMinute: 630, serviceName: "Gel manicure", durationMinutes: 60,
        priceCents: 4500, status: .booked, paid: false, canPay: false, canChange: true
    )

    override func setUp() async throws {
        try await super.setUp()
        routes.table = [
            "GET /api/v1/studio": (200, studioJSON),
            "GET /api/v1/services": (200, menuJSON),
            "GET /api/v1/availability?excludeBookingId=bk_1": (200, #"{"dates":[{"date":"2025-12-04","state":"bookable"},{"date":"2025-12-09","state":"bookable"}]}"#),
            "GET /api/v1/availability/2025-12-04?excludeBookingId=bk_1": (200, #"{"date":"2025-12-04","starts":[{"minute":630,"serviceIds":["svc_gel","svc_polish"]}]}"#),
            "GET /api/v1/availability/2025-12-09?excludeBookingId=bk_1": (200, #"{"date":"2025-12-09","starts":[{"minute":660,"serviceIds":["svc_gel","svc_polish"]}]}"#),
            "GET /api/v1/bookings": (200, #"{"upcoming":[\#(Self.bookingJSON())],"past":[]}"#),
        ]
        let routes = routes
        StubURLProtocol.handler = { request in
            let (status, body) = routes[StubRoutes.key(request)] ?? (404, #"{"error":"not_found"}"#)
            return (status, Data(body.utf8))
        }
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StubURLProtocol.self]
        api = APIClient(
            baseURL: URL(string: "http://localhost:3000")!,
            session: URLSession(configuration: config),
            tokenStore: InMemoryTokenStore(token: "session-abc")
        )
    }

    override func tearDown() {
        StubURLProtocol.handler = nil
        StubURLProtocol.recorded = []
        super.tearDown()
    }

    private func recorded(_ method: String, _ path: String) -> [URLRequest] {
        StubURLProtocol.recorded.filter { $0.httpMethod == method && $0.url?.path == path }
    }

    private static func json(_ request: URLRequest) throws -> [String: Any] {
        var data = request.httpBody ?? Data()
        if data.isEmpty, let stream = request.httpBodyStream {
            stream.open()
            defer { stream.close() }
            var buffer = [UInt8](repeating: 0, count: 4096)
            while stream.hasBytesAvailable {
                let read = stream.read(&buffer, maxLength: buffer.count)
                if read <= 0 { break }
                data.append(buffer, count: read)
            }
        }
        return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    // MARK: - API

    func testChangeIsAPatchOfTheBooking() async throws {
        routes["PATCH /api/v1/bookings/bk_1"] = (200, #"{"booking":\#(Self.bookingJSON(date: "2025-12-09", minute: 660))}"#)
        let moved = try await api.change("bk_1", ChangeBooking(serviceId: nil, date: "2025-12-09", startMinute: 660))
        XCTAssertEqual(moved.date, "2025-12-09")
        let sent = try Self.json(try XCTUnwrap(recorded("PATCH", "/api/v1/bookings/bk_1").last))
        XCTAssertEqual(sent["date"] as? String, "2025-12-09")
        XCTAssertEqual(sent["startMinute"] as? Int, 660)
        // An unchanged service is left out, so a move keeps the price it was booked at (ADR 0046).
        XCTAssertNil(sent["serviceId"])
    }

    func testCancelIsADeleteOfTheBooking() async throws {
        routes["DELETE /api/v1/bookings/bk_1"] = (200, #"{"booking":\#(Self.bookingJSON(status: "CANCELLED", canChange: false))}"#)
        let cancelled = try await api.cancel("bk_1")
        XCTAssertEqual(cancelled.status, .cancelled)
        XCTAssertEqual(recorded("DELETE", "/api/v1/bookings/bk_1").count, 1)
    }

    func testAvailabilityCanLeaveOutTheBookingBeingMoved() async throws {
        _ = try await api.availability(excluding: "bk_1")
        _ = try await api.starts(on: "2025-12-04", excluding: "bk_1")
        let urls = StubURLProtocol.recorded.compactMap { $0.url?.absoluteString }
        XCTAssertTrue(urls.contains("http://localhost:3000/api/v1/availability?excludeBookingId=bk_1"), "\(urls)")
        XCTAssertTrue(urls.contains("http://localhost:3000/api/v1/availability/2025-12-04?excludeBookingId=bk_1"), "\(urls)")
    }

    /// `bookingPaused` is new on `/me`; a server without it must still decode.
    func testMeDecodesBookingPausedAndToleratesItsAbsence() throws {
        let base = #""id":"u","name":"Mia","role":"CLIENT","stage":"active","canInvite":false,"termsVersionRequired":1,"isDemo":false"#
        let paused = try JSONDecoder.api.decode(Me.self, from: Data("{\(base),\"bookingPaused\":true}".utf8))
        XCTAssertEqual(paused.bookingPaused, true)
        let older = try JSONDecoder.api.decode(Me.self, from: Data("{\(base)}".utf8))
        XCTAssertNil(older.bookingPaused)
    }

    // MARK: - Change: the Book sheet, prefilled

    func testChangeOpensTheBookSheetPrefilledWithTheCurrentVisit() async {
        let model = BookFlowModel(store: VisitStore(api: api), changing: current)
        await model.load()

        XCTAssertEqual(model.screen, .choosing, "not the one-visit-at-a-time screen: this is the visit being moved")
        XCTAssertEqual(model.draft.date, "2025-12-04")
        XCTAssertEqual(model.draft.startMinute, 630)
        XCTAssertEqual(model.draft.serviceId, "svc_gel")
        XCTAssertEqual(model.submitTitle, "Move my visit")
        XCTAssertFalse(model.canSubmit, "nothing changed yet")
    }

    func testMoveMyVisitPatchesAndSaysAllSet() async throws {
        routes["PATCH /api/v1/bookings/bk_1"] = (200, #"{"booking":\#(Self.bookingJSON(date: "2025-12-09", minute: 660))}"#)
        var asked = 0
        let model = BookFlowModel(store: VisitStore(api: api), changing: current, onNewBooking: { asked += 1 })
        await model.load()
        await model.pick(DayCell(date: "2025-12-09", day: 9, kind: .bookable))
        model.selectTime(660)
        model.selectService("svc_gel")
        XCTAssertTrue(model.canSubmit)

        await model.book()

        let sent = try Self.json(try XCTUnwrap(recorded("PATCH", "/api/v1/bookings/bk_1").last))
        XCTAssertEqual(sent["date"] as? String, "2025-12-09")
        XCTAssertEqual(sent["startMinute"] as? Int, 660)
        XCTAssertNil(sent["serviceId"], "same service: not sent")
        XCTAssertTrue(recorded("POST", "/api/v1/bookings").isEmpty, "a move never books a second visit")
        guard case .booked(let booking) = model.screen else { return XCTFail("\(model.screen)") }
        XCTAssertEqual(model.doneTitle(for: booking), "All set — see you Tue 9 Dec at 11:00am.")
        // Moving a visit is not a first booking: no notification ask (ADR 0110 Q8, #161).
        XCTAssertEqual(asked, 0)
    }

    /// Moving to another day keeps the visit's service when it fits the new
    /// start, so "Move my visit" is ready after a day and a time.
    func testANewDayAndTimeKeepTheVisitsService() async {
        let model = BookFlowModel(store: VisitStore(api: api), changing: current)
        await model.load()
        await model.pick(DayCell(date: "2025-12-09", day: 9, kind: .bookable))
        model.selectTime(660)
        XCTAssertEqual(model.draft.serviceId, "svc_gel")
        XCTAssertTrue(model.canSubmit)
    }

    func testAChangedServiceIsSent() async throws {
        routes["PATCH /api/v1/bookings/bk_1"] = (200, #"{"booking":\#(Self.bookingJSON())}"#)
        let model = BookFlowModel(store: VisitStore(api: api), changing: current)
        await model.load()
        model.selectService("svc_polish")
        await model.book()
        let sent = try Self.json(try XCTUnwrap(recorded("PATCH", "/api/v1/bookings/bk_1").last))
        XCTAssertEqual(sent["serviceId"] as? String, "svc_polish")
    }

    func testAMoveRefusalShowsTheServersWords() async {
        routes["PATCH /api/v1/bookings/bk_1"] = (409, #"{"error":"same_day_change","message":"Your visit is today, so please message Yoyo to change it."}"#)
        let model = BookFlowModel(store: VisitStore(api: api), changing: current)
        await model.load()
        model.selectService("svc_polish")
        await model.book()
        XCTAssertEqual(model.message, "Your visit is today, so please message Yoyo to change it.")
        XCTAssertEqual(model.screen, .choosing)
    }

    // MARK: - Cancel

    func testCancelConfirmCopy() {
        XCTAssertEqual(SlotFormatter.cancelQuestion(current, in: calendar), "Cancel your visit on Thu 4 Dec at 10:30am?")
    }

    func testCancelDeletesThenSaysCancelledAndReloads() async {
        routes["DELETE /api/v1/bookings/bk_1"] = (200, #"{"booking":\#(Self.bookingJSON(status: "CANCELLED", canChange: false))}"#)
        let store = VisitStore(api: api)
        await store.refresh()
        routes["GET /api/v1/bookings"] = (200, #"{"upcoming":[],"past":[\#(Self.bookingJSON(status: "CANCELLED", canChange: false))]}"#)

        await store.cancel(current)

        XCTAssertEqual(recorded("DELETE", "/api/v1/bookings/bk_1").count, 1)
        XCTAssertEqual(store.notice, "Your visit is cancelled. Book again anytime.")
        XCTAssertNil(store.upcoming)
        XCTAssertNil(store.error)
    }

    func testACancelRefusalIsShownAndTheVisitStays() async {
        routes["DELETE /api/v1/bookings/bk_1"] = (409, #"{"error":"same_day_change","message":"Your visit is today, so please message Yoyo to change it."}"#)
        let store = VisitStore(api: api)
        await store.refresh()
        await store.cancel(current)
        XCTAssertEqual(store.error, "Your visit is today, so please message Yoyo to change it.")
        XCTAssertNil(store.notice)
        XCTAssertEqual(store.upcoming?.id, "bk_1")
    }

    // MARK: - Paused, up front

    func testAPausedClientIsToldOnMyAppointmentBeforeTryingToBook() async {
        routes["GET /api/v1/me"] = (200, #"{"id":"u","name":"Mia","role":"CLIENT","stage":"active","canInvite":false,"termsVersionRequired":1,"isDemo":false,"bookingPaused":true}"#)
        let store = VisitStore(api: api)
        await store.refresh()
        XCTAssertEqual(store.paused, "Booking is paused on your account. Message Yoyo and she'll sort it out.")
    }

    func testAClearedPauseGoesAwayOnRefresh() async {
        let store = VisitStore(api: api)
        store.paused = "Booking is paused on your account. Message Yoyo and she'll sort it out."
        routes["GET /api/v1/me"] = (200, #"{"id":"u","name":"Mia","role":"CLIENT","stage":"active","canInvite":false,"termsVersionRequired":1,"isDemo":false,"bookingPaused":false}"#)
        await store.refresh()
        XCTAssertNil(store.paused)
    }

    // MARK: - Past visits

    func testPastVisitWords() {
        func past(_ status: BookingStatus, paid: Bool) -> Booking {
            Booking(id: "p", date: "2025-11-04", startMinute: 600, serviceName: "Gel manicure", durationMinutes: 60,
                    priceCents: 4500, status: status, paid: paid, canPay: false, canChange: false)
        }
        XCTAssertEqual(PastVisitWord.for(past(.completed, paid: true)), "Paid")
        XCTAssertEqual(PastVisitWord.for(past(.completed, paid: false)), "Unpaid")
        XCTAssertEqual(PastVisitWord.for(past(.booked, paid: false)), "Unpaid")
        XCTAssertEqual(PastVisitWord.for(past(.cancelled, paid: false)), "Cancelled")
        XCTAssertEqual(PastVisitWord.for(past(.noShow, paid: false)), "Missed")
    }

    /// Cancelled bookings weren't visits: the list is what happened (or was missed).
    func testPastVisitsLeaveOutCancelledBookings() {
        func past(_ id: String, _ status: BookingStatus) -> Booking {
            Booking(id: id, date: "2025-11-04", startMinute: 600, serviceName: "Gel manicure", durationMinutes: 60,
                    priceCents: 4500, status: status, paid: false, canPay: false, canChange: false)
        }
        let listed = PastVisitWord.listed([past("a", .completed), past("b", .cancelled), past("c", .noShow), past("d", .booked)])
        XCTAssertEqual(listed.map(\.id), ["a", "c", "d"])
    }

    /// Opening Change fills in the visit without the user touching anything,
    /// so the sheet must not scroll the calendar away (the day grid stays in
    /// view); a pick by the user does scroll to the next step.
    func testPrefillDoesNotAutoScrollButAPickDoes() async {
        let model = BookFlowModel(store: VisitStore(api: api), changing: current)
        await model.load()
        XCTAssertFalse(model.followsSteps)
        await model.pick(DayCell(date: "2025-12-09", day: 9, kind: .bookable))
        XCTAssertTrue(model.followsSteps)

        let booking = BookFlowModel(store: VisitStore(api: api))
        XCTAssertTrue(booking.followsSteps, "a new booking scrolls step by step as before")
    }

    // MARK: - Add to Calendar (ADR 0110: no address)

    func testTheCalendarEventIsTheVisitInStudioTimeWithNoAddress() throws {
        let export = CalendarExport(booking: current, studioName: "Yoyo's", calendar: calendar)
        let event = try XCTUnwrap(export?.event(in: EKEventStore()))
        XCTAssertEqual(event.title, "Gel manicure at Yoyo's")
        // 10:30 in Los Angeles on 4 Dec 2025 is 18:30 UTC.
        XCTAssertEqual(event.startDate, ISO8601DateFormatter().date(from: "2025-12-04T18:30:00Z"))
        XCTAssertEqual(event.endDate, ISO8601DateFormatter().date(from: "2025-12-04T19:30:00Z"))
        XCTAssertNil(event.location)
        XCTAssertNil(event.structuredLocation)
        XCTAssertEqual(event.timeZone?.identifier, "America/Los_Angeles")
    }

    /// 8 Mar 2026 starts daylight time at 2am: 10:30 that day is 17:30 UTC,
    /// not 630 minutes after midnight (which would be 11:30).
    func testTheCalendarEventIsClockTimeOnADaylightSavingDay() throws {
        let dst = Booking(
            id: "bk", date: "2026-03-08", startMinute: 630, serviceName: "Gel manicure", durationMinutes: 60,
            priceCents: 4500, status: .booked, paid: false, canPay: false, canChange: true
        )
        let export = try XCTUnwrap(CalendarExport(booking: dst, studioName: "Yoyo's", calendar: calendar))
        XCTAssertEqual(export.start, ISO8601DateFormatter().date(from: "2026-03-08T17:30:00Z"))
    }
}

/// "METHOD path?query" → (status, body), read on URLSession's thread.
final class StubRoutes: @unchecked Sendable {
    private let lock = NSLock()
    private var storage: [String: (Int, String)] = [:]

    var table: [String: (Int, String)] {
        get { lock.withLock { storage } }
        set { lock.withLock { storage = newValue } }
    }

    subscript(key: String) -> (Int, String)? {
        get { lock.withLock { storage[key] } }
        set { lock.withLock { storage[key] = newValue } }
    }

    static func key(_ request: URLRequest) -> String {
        let url = request.url!
        let query = url.query.map { "?\($0)" } ?? ""
        return "\(request.httpMethod ?? "GET") \(url.path)\(query)"
    }
}
