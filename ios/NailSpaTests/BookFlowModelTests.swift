import XCTest
@testable import NailSpa

/// What the Book sheet does after a refusal (review of #97): the server's
/// message is shown, and the stale part of the screen is reloaded.
@MainActor
final class BookFlowModelTests: XCTestCase {
    private var model: BookFlowModel!
    /// Times the model reported a booking won (the notification ask).
    private var newBookings = 0
    /// Path → (status, body), read on URLSession's thread. "POST <path>" for writes.
    private let routes = Routes()

    private let day = "2026-12-04"
    private let studioJSON = """
    {"studioName":"Yoyo's","ownerName":"Yoyo","timezone":"America/Los_Angeles","dayStartMinute":540,
     "dayEndMinute":840,"slotStepMinutes":30,"bookingWindowDays":28,"venmoHandle":null}
    """
    private let menuJSON = """
    {"services":[{"id":"svc_gel","name":"Gel manicure","priceCents":4500,"durationMinutes":60},
                 {"id":"svc_polish","name":"Classic manicure","priceCents":3000,"durationMinutes":45}]}
    """

    override func setUp() async throws {
        try await super.setUp()
        routes.table = [
            "/api/v1/studio": (200, studioJSON),
            "/api/v1/services": (200, menuJSON),
            "/api/v1/availability": (200, #"{"dates":[{"date":"2026-12-03","state":"bookable"},{"date":"2026-12-04","state":"bookable"}]}"#),
            "/api/v1/availability/2026-12-04": (200, #"{"date":"2026-12-04","starts":[{"minute":780,"serviceIds":["svc_gel","svc_polish"]}]}"#),
            "/api/v1/bookings": (200, #"{"upcoming":[],"past":[]}"#),
        ]
        let routes = routes
        StubURLProtocol.handler = { request in
            let key = (request.httpMethod == "POST" ? "POST " : "") + request.url!.path
            let (status, body) = routes[key] ?? (404, #"{"error":"not_found"}"#)
            return (status, Data(body.utf8))
        }
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StubURLProtocol.self]
        let api = APIClient(
            baseURL: URL(string: "http://localhost:3000")!,
            session: URLSession(configuration: config),
            tokenStore: InMemoryTokenStore(token: "session-abc")
        )
        model = BookFlowModel(store: VisitStore(api: api), onNewBooking: { [weak self] in self?.newBookings += 1 })
        await model.load()
        await model.pick(DayCell(date: day, day: 4, kind: .bookable))
        model.selectTime(780)
        model.selectService("svc_gel")
        XCTAssertTrue(model.draft.isComplete)
    }

    override func tearDown() {
        StubURLProtocol.handler = nil
        StubURLProtocol.recorded = []
        super.tearDown()
    }

    private func requests(to path: String) -> Int {
        StubURLProtocol.recorded.filter { $0.url?.path == path && $0.httpMethod == "GET" }.count
    }

    // MARK: - Nothing bookable (#197, ADR 0120)

    private func loadWindow(_ json: String) async {
        routes["/api/v1/availability"] = (200, json)
        await model.load()
    }

    /// No service fits the day: every date is closed, and the sheet says she
    /// isn't taking bookings, not that she is fully booked.
    func testMenuThatDoesNotFitSaysNotTakingBookings() async {
        await loadWindow(#"{"dates":[{"date":"2026-12-03","state":"closed"},{"date":"2026-12-04","state":"closed"}],"menuFits":false}"#)
        XCTAssertEqual(model.closedWindow, .notTakingBookings)
        XCTAssertEqual(model.closedWindowText, "Yoyo isn't taking bookings yet.")
    }

    func testEveryDayClosedOrTakenWithAMenuThatFitsIsFullyBooked() async {
        await loadWindow(#"{"dates":[{"date":"2026-12-03","state":"taken"},{"date":"2026-12-04","state":"closed"}],"menuFits":true}"#)
        XCTAssertEqual(model.closedWindow, .fullyBooked)
        XCTAssertEqual(model.closedWindowText, "Yoyo's fully booked for the next 4 weeks. New days open each morning.")
    }

    /// The server in production before ADR 0120 sends no flag: as before.
    func testAnOlderServerWithoutTheFlagStillReadsAsFullyBooked() async {
        await loadWindow(#"{"dates":[{"date":"2026-12-03","state":"closed"}]}"#)
        XCTAssertEqual(model.closedWindow, .fullyBooked)
    }

    func testAnOpenDayMeansNoClosedWindow() {
        XCTAssertNil(model.closedWindow)
        XCTAssertNil(model.closedWindowText)
    }

    /// The flag wins even if a day somehow read bookable: the server says
    /// nothing on the menu can be booked.
    func testNotTakingBookingsEvenWithNoDates() async {
        await loadWindow(#"{"dates":[],"menuFits":false}"#)
        XCTAssertEqual(model.closedWindow, .notTakingBookings)
    }

    func testTooLongForStartReloadsTheDaysStartsAndDropsWhatNoLongerFits() async {
        routes["POST /api/v1/bookings"] = (400, #"{"error":"too_long_for_start","message":"Too long for a 1:00pm start — try an earlier time."}"#)
        routes["/api/v1/availability/2026-12-04"] = (200, #"{"date":"2026-12-04","starts":[{"minute":780,"serviceIds":["svc_polish"]}]}"#)

        await model.book()

        XCTAssertEqual(model.message, "Too long for a 1:00pm start — try an earlier time.")
        XCTAssertEqual(requests(to: "/api/v1/availability/2026-12-04"), 2)
        XCTAssertEqual(model.draft.date, day)
        XCTAssertEqual(model.draft.startMinute, 780)
        XCTAssertNil(model.draft.serviceId, "gel no longer fits at 1:00pm")
        XCTAssertEqual(model.screen, .choosing)
    }

    func testServiceUnavailableClearsTheServiceAndReloadsMenuAndStarts() async {
        routes["POST /api/v1/bookings"] = (400, #"{"error":"service_unavailable","message":"That service isn't on the menu any more. Pick another?"}"#)
        routes["/api/v1/services"] = (200, #"{"services":[{"id":"svc_polish","name":"Classic manicure","priceCents":3000,"durationMinutes":45}]}"#)

        await model.book()

        XCTAssertEqual(model.message, "That service isn't on the menu any more. Pick another?")
        XCTAssertNil(model.draft.serviceId)
        XCTAssertEqual(model.services.map(\.id), ["svc_polish"])
        XCTAssertEqual(requests(to: "/api/v1/services"), 2)
        XCTAssertEqual(requests(to: "/api/v1/availability/2026-12-04"), 2)
        XCTAssertEqual(model.draft.startMinute, 780)
    }

    func testDayTakenClearsTheDayAndRefreshesTheGrid() async {
        routes["POST /api/v1/bookings"] = (409, #"{"error":"day_taken","message":"Someone just booked that day. Pick another?"}"#)
        await model.book()
        XCTAssertEqual(model.message, "Someone just booked that day. Pick another?")
        XCTAssertNil(model.draft.date)
        XCTAssertEqual(requests(to: "/api/v1/availability"), 2)
        XCTAssertEqual(newBookings, 0, "refused: nothing booked, so no notification ask")
    }

    // MARK: - The first-booking notification ask (ADR 0110 Q8, #161)

    /// Opening the sheet and picking a slot ask nothing; the ask follows a
    /// booking the server accepted.
    func testANewBookingAsksForNotificationsOnlyOnceTheServerAcceptsIt() async {
        XCTAssertEqual(newBookings, 0, "the sheet opened and a slot was picked: not yet")
        routes["POST /api/v1/bookings"] = (201, """
        {"booking":{"id":"bk_new","date":"2026-12-04","startMinute":780,"serviceName":"Gel manicure","durationMinutes":60,
         "priceCents":4500,"status":"BOOKED","paid":false,"canPay":false,"canChange":true}}
        """)

        await model.book()

        guard case .booked = model.screen else { return XCTFail("\(model.screen)") }
        XCTAssertEqual(newBookings, 1)
    }
}

private final class Routes: @unchecked Sendable {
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
}
