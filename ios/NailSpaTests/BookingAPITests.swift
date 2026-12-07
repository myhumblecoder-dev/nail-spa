import XCTest
@testable import NailSpa

/// The booking endpoints the client calls (architecture §4): paths, bodies
/// and the DTOs decoded from the server's real shapes.
final class BookingAPITests: XCTestCase {
    private var client: APIClient!

    override func setUp() {
        super.setUp()
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StubURLProtocol.self]
        client = APIClient(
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

    private func respond(_ status: Int, _ body: String) {
        StubURLProtocol.handler = { _ in (status, Data(body.utf8)) }
    }

    private var lastRequest: URLRequest? { StubURLProtocol.recorded.last }

    func testStudio() async throws {
        respond(200, """
        {"studioName":"Yoyo's","ownerName":"Yoyo","timezone":"America/Los_Angeles","dayStartMinute":540,
         "dayEndMinute":840,"slotStepMinutes":30,"bookingWindowDays":28,"venmoHandle":null}
        """)
        let studio = try await client.studio()
        XCTAssertEqual(studio.ownerName, "Yoyo")
        XCTAssertEqual(studio.timezone, "America/Los_Angeles")
        XCTAssertNil(studio.venmoHandle)
        XCTAssertEqual(lastRequest?.url?.absoluteString, "http://localhost:3000/api/v1/studio")
    }

    func testServices() async throws {
        respond(200, #"{"services":[{"id":"svc_gel","name":"Gel manicure","priceCents":4500,"durationMinutes":60}]}"#)
        let services = try await client.services()
        XCTAssertEqual(services, [Service(id: "svc_gel", name: "Gel manicure", priceCents: 4500, durationMinutes: 60)])
        XCTAssertEqual(lastRequest?.url?.path, "/api/v1/services")
    }

    func testAvailabilityDecodesStatesAndToleratesNewOnes() async throws {
        respond(200, #"{"dates":[{"date":"2026-12-02","state":"taken"},{"date":"2026-12-03","state":"bookable"},{"date":"2026-12-06","state":"closed"},{"date":"2026-12-07","state":"maybe"}]}"#)
        let reply = try await client.availability()
        XCTAssertEqual(reply.dates.map(\.state), [.taken, .bookable, .closed, .unknown])
        XCTAssertEqual(lastRequest?.url?.absoluteString, "http://localhost:3000/api/v1/availability")
    }

    /// `menuFits: false` (ADR 0120, #197): every day is closed because no
    /// service fits, which is not the same as fully booked.
    func testAvailabilityReadsMenuFits() async throws {
        respond(200, #"{"dates":[{"date":"2026-12-03","state":"closed"}],"menuFits":false}"#)
        let empty = try await client.availability()
        XCTAssertFalse(empty.menuFits)
        respond(200, #"{"dates":[{"date":"2026-12-03","state":"bookable"}],"menuFits":true}"#)
        let fits = try await client.availability()
        XCTAssertTrue(fits.menuFits)
    }

    /// The server in production before ADR 0120 sends no `menuFits`: closed
    /// days then keep meaning what they always did.
    func testAvailabilityWithoutMenuFitsMeansTheMenuFits() async throws {
        respond(200, #"{"dates":[{"date":"2026-12-03","state":"closed"}]}"#)
        let reply = try await client.availability()
        XCTAssertTrue(reply.menuFits)
    }

    func testStartsForADate() async throws {
        respond(200, #"{"date":"2026-12-04","starts":[{"minute":750,"serviceIds":["svc_gel","svc_polish"]}]}"#)
        let starts = try await client.starts(on: "2026-12-04")
        XCTAssertEqual(starts, [StartTime(minute: 750, serviceIds: ["svc_gel", "svc_polish"])])
        XCTAssertEqual(lastRequest?.url?.absoluteString, "http://localhost:3000/api/v1/availability/2026-12-04")
    }

    func testBookingsList() async throws {
        respond(200, """
        {"upcoming":[{"id":"bk_1","date":"2026-12-04","startMinute":630,"serviceName":"Gel manicure","durationMinutes":60,
          "priceCents":4500,"status":"BOOKED","paid":false,"canPay":false,"canChange":true}],
         "past":[{"id":"bk_0","date":"2026-11-01","startMinute":600,"serviceName":"Classic manicure","durationMinutes":45,
          "priceCents":3000,"status":"NO_SHOW","paid":false,"canPay":false,"canChange":false}]}
        """)
        let list = try await client.bookings()
        XCTAssertEqual(list.upcoming.first?.status, .booked)
        XCTAssertEqual(list.past.first?.status, .noShow)
        XCTAssertEqual(lastRequest?.url?.path, "/api/v1/bookings")
    }

    func testBookPostsTheDraft() async throws {
        respond(201, """
        {"booking":{"id":"bk_1","date":"2026-12-04","startMinute":630,"serviceName":"Gel manicure","durationMinutes":60,
          "priceCents":4500,"status":"BOOKED","paid":false,"canPay":false,"canChange":true}}
        """)
        let booking = try await client.book(NewBooking(serviceId: "svc_gel", date: "2026-12-04", startMinute: 630))
        XCTAssertEqual(booking.id, "bk_1")
        XCTAssertEqual(lastRequest?.httpMethod, "POST")
        XCTAssertEqual(lastRequest?.url?.path, "/api/v1/bookings")
        let body = try XCTUnwrap(lastRequest.flatMap(Self.body))
        let sent = try JSONSerialization.jsonObject(with: body) as? [String: Any]
        XCTAssertEqual(sent?["serviceId"] as? String, "svc_gel")
        XCTAssertEqual(sent?["date"] as? String, "2026-12-04")
        XCTAssertEqual(sent?["startMinute"] as? Int, 630)
    }

    func testABookingRefusalKeepsTheServersMessage() async {
        respond(409, #"{"error":"day_taken","message":"Someone just booked that day. Pick another?"}"#)
        do {
            _ = try await client.book(NewBooking(serviceId: "svc_gel", date: "2026-12-04", startMinute: 630))
            XCTFail("expected a refusal")
        } catch {
            XCTAssertEqual(error as? APIError, .server(status: 409, code: "day_taken", message: "Someone just booked that day. Pick another?"))
        }
    }

    // MARK: - Show address (ADR 0110, ux-design §4.11)

    /// The server's yes/no for the button. A server that doesn't send it
    /// reads as no, so the button never shows by default.
    func testBookingCarriesCanShowAddressAndDefaultsToNo() async throws {
        respond(200, """
        {"upcoming":[{"id":"bk_1","date":"2026-12-04","startMinute":630,"serviceName":"Gel manicure","durationMinutes":60,
          "priceCents":4500,"status":"BOOKED","paid":false,"canPay":false,"canChange":true,"canShowAddress":true}],
         "past":[{"id":"bk_0","date":"2026-11-01","startMinute":600,"serviceName":"Classic manicure","durationMinutes":45,
          "priceCents":3000,"status":"COMPLETED","paid":true,"canPay":false,"canChange":false}]}
        """)
        let list = try await client.bookings()
        XCTAssertEqual(list.upcoming.first?.canShowAddress, true)
        XCTAssertEqual(list.past.first?.canShowAddress, false)
    }

    func testAddressIsFetchedForThatBooking() async throws {
        respond(200, #"{"address":"123 Example Lane, Springfield","addressNote":"Side door, ring the bell."}"#)
        let shown = try await client.address(for: "bk_1")
        XCTAssertEqual(shown, StudioAddress(address: "123 Example Lane, Springfield", addressNote: "Side door, ring the bell."))
        XCTAssertEqual(lastRequest?.httpMethod, "GET")
        XCTAssertEqual(lastRequest?.url?.absoluteString, "http://localhost:3000/api/v1/bookings/bk_1/address")
    }

    func testAddressWithoutANoteAndAnEncodedId() async throws {
        respond(200, #"{"address":"1 Sample Street, Springfield","addressNote":null}"#)
        let shown = try await client.address(for: "a/b")
        XCTAssertNil(shown.addressNote)
        XCTAssertEqual(lastRequest?.url?.absoluteString, "http://localhost:3000/api/v1/bookings/a%2Fb/address")
    }

    func testAnAddressRefusalIsANotFound() async {
        respond(404, #"{"error":"not_found"}"#)
        do {
            _ = try await client.address(for: "bk_1")
            XCTFail("expected a refusal")
        } catch {
            XCTAssertEqual((error as? APIError)?.isNotFound, true)
        }
    }

    /// URLProtocol sees the body as a stream, not httpBody.
    private static func body(of request: URLRequest) -> Data? {
        if let data = request.httpBody { return data }
        guard let stream = request.httpBodyStream else { return nil }
        stream.open()
        defer { stream.close() }
        var data = Data()
        var buffer = [UInt8](repeating: 0, count: 4096)
        while stream.hasBytesAvailable {
            let read = stream.read(&buffer, maxLength: buffer.count)
            if read <= 0 { break }
            data.append(buffer, count: read)
        }
        return data
    }
}
