import XCTest
@testable import NailSpa

/// The owner settings routes S9.8 calls (architecture §4): paths, bodies,
/// and the JSON `src/lib/settings.ts`, `src/lib/menu.ts` and
/// `src/lib/payments.ts` return.
final class OwnerSettingsAPITests: XCTestCase {
    private var client: APIClient!

    static let settingsJSON = """
    {"studioName":"Nail Spa","ownerName":"Yoyo","timezone":"America/New_York","secretPhrase":"babycakes",
     "dayStartMinute":540,"dayEndMinute":840,"slotStepMinutes":30,"bookingWindowDays":28,"maxUpcoming":1,
     "noShowLimit":2,"inviteTtlDays":7,"requestTimeoutHours":48,"termsVersion":1,"studioTerms":"Be kind.",
     "venmoHandle":"yoyo-nails","address":"123 Example Lane, Springfield","addressNote":"Side door, ring the bell.",
     "updatedAt":"2026-12-05T10:00:00.000Z"}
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

    private func sentJSON() -> NSDictionary? {
        guard let request = lastRequest,
              let data = request.httpBody ?? request.httpBodyStream.map(Self.read) else { return nil }
        return try? JSONSerialization.jsonObject(with: data) as? NSDictionary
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

    // MARK: - Settings

    func testSettingsDecodeTheOwnerDto() async throws {
        respond(200, #"{"settings":\#(Self.settingsJSON)}"#)
        let settings = try await client.ownerSettings()
        XCTAssertEqual(lastRequest?.url?.path, "/api/v1/owner/settings")
        XCTAssertEqual(lastRequest?.httpMethod, "GET")
        XCTAssertEqual(settings.secretPhrase, "babycakes")
        XCTAssertEqual(settings.dayStartMinute, 540)
        XCTAssertEqual(settings.inviteTtlDays, 7)
        XCTAssertEqual(settings.termsVersion, 1)
        XCTAssertEqual(settings.address, "123 Example Lane, Springfield")
    }

    func testClearedFieldsDecodeAsNil() throws {
        let json = Self.settingsJSON
            .replacingOccurrences(of: #""yoyo-nails""#, with: "null")
            .replacingOccurrences(of: #""123 Example Lane, Springfield""#, with: "null")
            .replacingOccurrences(of: #""Side door, ring the bell.""#, with: "null")
        let settings = try JSONDecoder.api.decode(OwnerSettings.self, from: Data(json.utf8))
        XCTAssertNil(settings.venmoHandle)
        XCTAssertNil(settings.address)
        XCTAssertNil(settings.addressNote)
    }

    func testSavingPatchesOnlyTheChangedFields() async throws {
        respond(200, #"{"settings":\#(Self.settingsJSON.replacingOccurrences(of: "\"dayStartMinute\":540", with: "\"dayStartMinute\":600"))}"#)
        let original = try JSONDecoder.api.decode(OwnerSettings.self, from: Data(Self.settingsJSON.utf8))
        var draft = SettingsDraft(original)
        draft.dayStartMinute = 600

        let saved = try await client.updateOwnerSettings(draft.patch(against: original))
        XCTAssertEqual(lastRequest?.httpMethod, "PATCH")
        XCTAssertEqual(lastRequest?.url?.path, "/api/v1/owner/settings")
        XCTAssertEqual(sentJSON(), ["dayStartMinute": 600])
        XCTAssertEqual(saved.dayStartMinute, 600)
    }

    /// The settings routes' messages are written for Yoyo (ADR 0085), so an
    /// owner screen shows them under the field.
    func testARefusalCarriesTheServersMessageForYoyo() async throws {
        respond(400, #"{"error":"invalid_settings","message":"Opening time has to be before closing time."}"#)
        do {
            _ = try await client.updateOwnerSettings(OwnerSettingsPatch())
            XCTFail("expected a refusal")
        } catch {
            XCTAssertEqual(error as? APIError, .server(status: 400, code: "invalid_settings", message: "Opening time has to be before closing time."))
            XCTAssertEqual(SettingsError.message(for: error), "Opening time has to be before closing time.")
        }
    }

    func testARefusalWithoutAMessageOrAnOutageReadsAsGeneric() {
        XCTAssertEqual(SettingsError.message(for: APIError.server(status: 500, code: "internal", message: nil)), ErrorCopy.generic)
        XCTAssertEqual(SettingsError.message(for: APIError.badStatus(502)), ErrorCopy.generic)
        XCTAssertEqual(SettingsError.message(for: URLError(.notConnectedToInternet)), ErrorCopy.generic)
    }

    /// A code this build doesn't know (a future route change) never shows
    /// raw server text: only the codes whose messages the settings routes
    /// write for Yoyo do.
    func testAnUnknownCodesMessageIsNotShown() {
        let error = APIError.server(status: 409, code: "something_new", message: "internal detail")
        XCTAssertEqual(SettingsError.message(for: error), ErrorCopy.generic)
    }

    // MARK: - Menu

    func testTheMenuListsInactiveServicesToo() async throws {
        respond(200, """
        {"services":[{"id":"svc_gel","name":"Gel manicure","priceCents":4500,"durationMinutes":60,"active":true,"sortOrder":0},
          {"id":"svc_old","name":"Old thing","priceCents":1000,"durationMinutes":15,"active":false,"sortOrder":9}]}
        """)
        let menu = try await client.ownerServices()
        XCTAssertEqual(lastRequest?.url?.path, "/api/v1/owner/services")
        XCTAssertEqual(menu.map(\.id), ["svc_gel", "svc_old"])
        XCTAssertEqual(menu.map(\.active), [true, false])
    }

    func testAddingAServicePostsIt() async throws {
        respond(201, #"{"service":{"id":"svc_new","name":"Polish change","priceCents":2000,"durationMinutes":30,"active":true,"sortOrder":4}}"#)
        var draft = ServiceDraft()
        draft.name = "Polish change"
        draft.priceText = "20"
        draft.durationMinutes = 30
        let service = try await client.addService(XCTUnwrap(draft.newService))
        XCTAssertEqual(lastRequest?.httpMethod, "POST")
        XCTAssertEqual(lastRequest?.url?.path, "/api/v1/owner/services")
        XCTAssertEqual(sentJSON(), ["name": "Polish change", "priceCents": 2000, "durationMinutes": 30, "active": true])
        XCTAssertEqual(service.id, "svc_new")
    }

    func testEditingAServicePatchesIt() async throws {
        respond(200, #"{"service":{"id":"svc_gel","name":"Gel manicure","priceCents":5000,"durationMinutes":60,"active":true,"sortOrder":0}}"#)
        let gel = OwnerService(id: "svc_gel", name: "Gel manicure", priceCents: 4500, durationMinutes: 60, active: true, sortOrder: 0)
        var draft = ServiceDraft(gel)
        draft.priceText = "50"
        let saved = try await client.updateService("svc_gel", XCTUnwrap(draft.patch(against: gel)))
        XCTAssertEqual(lastRequest?.httpMethod, "PATCH")
        XCTAssertEqual(lastRequest?.url?.path, "/api/v1/owner/services/svc_gel")
        XCTAssertEqual(sentJSON(), ["priceCents": 5000])
        XCTAssertEqual(saved.priceCents, 5000)
    }

    // MARK: - Payments log

    func testThePaymentsLogAsksForAMonthAndKeepsTheServersTotals() async throws {
        respond(200, """
        {"from":"2026-11-01","to":"2026-11-30","payments":[
          {"id":"bk_1","date":"2026-11-05","startMinute":600,"clientId":"persona_l1","clientName":"Kara Lee",
           "serviceName":"Gel full set","priceCents":7500,"paid":true,"paidAt":"2026-11-05T16:00:00.000Z"},
          {"id":"bk_2","date":"2026-11-28","startMinute":630,"clientId":"gone","clientName":null,
           "serviceName":"Spa pedicure","priceCents":5500,"paid":false,"paidAt":null}],
         "totals":{"count":2,"totalCents":13000,"paidCount":1,"paidCents":7500,"unpaidCount":1,"unpaidCents":5500}}
        """)
        let log = try await client.ownerPayments(month: "2026-11")
        XCTAssertEqual(lastRequest?.url?.path, "/api/v1/owner/payments")
        XCTAssertEqual(lastRequest?.url?.query, "from=2026-11-01&to=2026-11-30")
        XCTAssertEqual(log.payments.map(\.paid), [true, false])
        XCTAssertNil(log.payments[1].clientName)
        XCTAssertEqual(log.totals.paidCents, 7500)
        XCTAssertEqual(log.totals.unpaidCents, 5500)
        XCTAssertEqual(log.totals.totalCents, 13000)
    }

    func testAPaymentRowSaysPaidOrUnpaidAndNamesAFormerClient() throws {
        let row = PaymentRow(id: "bk", date: "2026-11-28", startMinute: 630, clientId: "c", clientName: nil,
                             serviceName: "Spa pedicure", priceCents: 5500, paid: false, paidAt: nil)
        XCTAssertEqual(row.statusLabel, "Unpaid")
        XCTAssertEqual(row.displayName, "Former client")
        let paid = PaymentRow(id: "bk", date: "2026-11-05", startMinute: 600, clientId: "c", clientName: "Kara Lee",
                              serviceName: "Gel full set", priceCents: 7500, paid: true, paidAt: "2026-11-05T16:00:00.000Z")
        XCTAssertEqual(paid.statusLabel, "Paid")
        XCTAssertEqual(paid.displayName, "Kara Lee")
    }
}
