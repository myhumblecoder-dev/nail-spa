import XCTest
@testable import NailSpa

/// The owner endpoints S9.6 calls (architecture §4): request shape and the
/// real JSON the server returns (`ownerBookingDto`, `ownerToday`).
final class OwnerAPITests: XCTestCase {
    private var client: APIClient!

    private let karaJSON = """
    {"id":"bk_kara","clientId":"persona_l1","clientName":"Kara Lee","date":"2026-12-04","startMinute":630,
     "serviceName":"Gel manicure","durationMinutes":60,"priceCents":4500,"status":"BOOKED","paidAt":null}
    """

    override func setUp() {
        super.setUp()
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StubURLProtocol.self]
        client = APIClient(
            baseURL: URL(string: "http://localhost:3000")!,
            session: URLSession(configuration: config),
            tokenStore: InMemoryTokenStore(token: "owner-token")
        )
    }

    override func tearDown() {
        StubURLProtocol.handler = nil
        StubURLProtocol.recorded = []
        super.tearDown()
    }

    private func respond(_ status: Int, _ body: String) {
        StubURLProtocol.handler = { _ in (status, Data(body.utf8)) }
    }

    private var lastRequest: URLRequest? { StubURLProtocol.recorded.last }

    private func bodyJSON(_ request: URLRequest?) -> [String: String]? {
        guard let data = request?.httpBody ?? request?.httpBodyStream.map(Self.read) else { return nil }
        return try? JSONSerialization.jsonObject(with: data) as? [String: String]
    }

    private static func read(_ stream: InputStream) -> Data {
        stream.open()
        defer { stream.close() }
        var data = Data()
        var buffer = [UInt8](repeating: 0, count: 1024)
        while stream.hasBytesAvailable {
            let n = stream.read(&buffer, maxLength: buffer.count)
            if n <= 0 { break }
            data.append(buffer, count: n)
        }
        return data
    }

    func testTodayDecodesNeedsYouAndTheBooking() async throws {
        respond(200, """
        {"date":"2026-12-04","closed":false,"booking":\(karaJSON),"notesCount":2,
         "needsYou":{"requests":1,"unpaid":[{"bookingId":"bk_mia","clientName":"Mia Chen","priceCents":5500,"date":"2026-11-24"}],"unreadThreads":0}}
        """)
        let today = try await client.ownerToday()

        XCTAssertEqual(lastRequest?.url?.absoluteString, "http://localhost:3000/api/v1/owner/today")
        XCTAssertEqual(today.date, "2026-12-04")
        XCTAssertEqual(today.booking?.clientName, "Kara Lee")
        XCTAssertEqual(today.booking?.status, .booked)
        XCTAssertEqual(today.notesCount, 2)
        XCTAssertEqual(today.needsYou.requests, 1)
        XCTAssertEqual(today.needsYou.unpaid, [UnpaidItem(bookingId: "bk_mia", clientName: "Mia Chen", priceCents: 5500, date: "2026-11-24")])
    }

    func testCalendarAsksForTheRangeAndDecodesClosedDays() async throws {
        respond(200, """
        {"days":[{"date":"2026-12-04","closed":false,"booking":\(karaJSON)},
                 {"date":"2026-12-06","closed":true,"closedNote":"Family"},
                 {"date":"2026-12-07","closed":false}]}
        """)
        let days = try await client.ownerCalendar(from: "2026-12-01", to: "2026-12-31")

        XCTAssertEqual(lastRequest?.url?.absoluteString, "http://localhost:3000/api/v1/owner/calendar?from=2026-12-01&to=2026-12-31")
        XCTAssertEqual(days.count, 3)
        XCTAssertEqual(days[0].booking?.startMinute, 630)
        XCTAssertEqual(days[1], OwnerDay(date: "2026-12-06", closed: true, closedNote: "Family"))
        XCTAssertNil(days[2].booking)
    }

    /// `menuIssue` (ADR 0120, #197): why no client can book, on Today and
    /// the calendar. Null, missing (an older server) or a value this build
    /// doesn't know must all decode.
    func testTodayDecodesMenuIssue() throws {
        func today(_ menuIssue: String?) throws -> OwnerToday {
            let field = menuIssue.map { #","menuIssue":\#($0)"# } ?? ""
            let json = #"{"date":"2026-12-04","closed":false,"notesCount":0,"needsYou":{"requests":0,"unpaid":[],"unreadThreads":0}\#(field)}"#
            return try JSONDecoder.api.decode(OwnerToday.self, from: Data(json.utf8))
        }
        XCTAssertEqual(try today(#""no_services""#).menuIssue, .noServices)
        XCTAssertEqual(try today(#""none_fit_hours""#).menuIssue, .noneFitHours)
        XCTAssertEqual(try today(#""menu_on_fire""#).menuIssue, .unknown)
        XCTAssertNil(try today("null").menuIssue)
        XCTAssertNil(try today(nil).menuIssue)
    }

    func testCalendarReplyDecodesMenuIssue() async throws {
        respond(200, #"{"days":[{"date":"2026-12-07","closed":false}],"menuIssue":"no_services"}"#)
        let reply = try await client.ownerCalendarReply(from: "2026-12-01", to: "2026-12-31")
        XCTAssertEqual(reply.menuIssue, .noServices)
        XCTAssertEqual(reply.days, [OwnerDay(date: "2026-12-07", closed: false)])
        XCTAssertEqual(lastRequest?.url?.absoluteString, "http://localhost:3000/api/v1/owner/calendar?from=2026-12-01&to=2026-12-31")

        respond(200, #"{"days":[]}"#)
        let older = try await client.ownerCalendarReply(from: "2026-12-01", to: "2026-12-31")
        XCTAssertNil(older.menuIssue)
    }

    /// A status added server-side must not make the calendar undecodable.
    func testAnUnknownBookingStatusDecodesAsUnknown() throws {
        let json = karaJSON.replacingOccurrences(of: "\"BOOKED\"", with: "\"SOMETHING_NEW\"")
        XCTAssertEqual(try JSONDecoder.api.decode(OwnerBooking.self, from: Data(json.utf8)).status, .unknown)
    }

    func testBookingActionPatchesWithTheWireName() async throws {
        respond(200, #"{"booking":\#(karaJSON.replacingOccurrences(of: "\"BOOKED\"", with: "\"NO_SHOW\""))}"#)
        let updated = try await client.ownerBooking("bk_kara", .noShow)

        XCTAssertEqual(lastRequest?.url?.absoluteString, "http://localhost:3000/api/v1/owner/bookings/bk_kara")
        XCTAssertEqual(lastRequest?.httpMethod, "PATCH")
        XCTAssertEqual(bodyJSON(lastRequest), ["action": "no_show"])
        XCTAssertEqual(updated.status, .noShow)
    }

    func testABadTransitionCarriesTheServerMessage() async {
        respond(409, #"{"error":"bad_transition","message":"That visit can't be marked that way."}"#)
        do {
            _ = try await client.ownerBooking("bk_kara", .complete)
            XCTFail("expected a refusal")
        } catch {
            XCTAssertEqual(OwnerError.message(for: error), "That visit can't be marked that way.")
        }
    }

    func testCloseAndReopenADay() async throws {
        respond(200, #"{"date":"2026-12-05","closed":true}"#)
        try await client.closeDay("2026-12-05")
        XCTAssertEqual(lastRequest?.url?.absoluteString, "http://localhost:3000/api/v1/owner/closed-days/2026-12-05")
        XCTAssertEqual(lastRequest?.httpMethod, "PUT")

        respond(200, #"{"date":"2026-12-05","closed":false}"#)
        try await client.reopenDay("2026-12-05")
        XCTAssertEqual(lastRequest?.httpMethod, "DELETE")
    }

    func testGenericErrorsReadAsTheGenericLine() {
        XCTAssertEqual(OwnerError.message(for: APIError.badStatus(502)), "Something went wrong on our side. Please try again.")
        XCTAssertEqual(OwnerError.message(for: URLError(.notConnectedToInternet)), "Something went wrong on our side. Please try again.")
    }
}
