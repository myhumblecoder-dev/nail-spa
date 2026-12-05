import AuthenticationServices
import XCTest
@testable import NailSpa

/// A stand-in for Apple's sheet at deletion: hands back a code, or fails as
/// the sheet would, and counts how often it was shown.
@MainActor
final class FakeReauthorizer: AppleReauthorizing {
    var result: Result<String?, Error>
    private(set) var asked = 0

    init(_ result: Result<String?, Error>) {
        self.result = result
    }

    func authorizationCode() async throws -> String? {
        asked += 1
        return try result.get()
    }
}

/// The Account tab (S12.3, #52): the name, and deleting the account
/// (ADR 0040, 0041, 0105). Deleting asks Apple for a fresh authorization code
/// (single-use, about five minutes) so the server can revoke Apple's tokens,
/// sends `DELETE /api/v1/me {confirm: "DELETE", appleAuthorizationCode}`, and
/// forgets the session only once the server confirms.
@MainActor
final class AccountTests: XCTestCase {
    private var store: InMemoryTokenStore!
    private var deviceTokens: InMemoryDeviceTokenStore!
    private var state: AppState!

    private func meJSON(name: String = "Kara Lee", role: String = "CLIENT", stage: String = "active", canInvite: Bool = true) -> String {
        """
        {"id":"persona_l1","name":"\(name)","role":"\(role)","stage":"\(stage)","canInvite":\(canInvite),
         "termsVersionRequired":1,"isDemo":false}
        """
    }

    override func setUp() async throws {
        try await super.setUp()
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StubURLProtocol.self]
        store = InMemoryTokenStore()
        deviceTokens = InMemoryDeviceTokenStore()
        state = AppState(
            baseURL: URL(string: "http://localhost:3000")!,
            tokenStore: store,
            session: URLSession(configuration: config),
            push: FakePushSystem(), deviceTokens: deviceTokens
        )
    }

    override func tearDown() async throws {
        StubURLProtocol.handler = nil
        StubURLProtocol.recorded = []
        try await super.tearDown()
    }

    /// `[METHOD path: (status, body)]`; anything else is a 404.
    private func respond(_ routes: [String: (Int, String)]) {
        StubURLProtocol.handler = { request in
            let key = "\(request.httpMethod ?? "GET") \(request.url?.path ?? "")"
            let (status, body) = routes[key] ?? (404, "")
            return (status, Data(body.utf8))
        }
    }

    private var calls: [String] {
        StubURLProtocol.recorded.map { "\($0.httpMethod ?? "GET") \($0.url?.path ?? "")" }
    }

    /// URLProtocol hands the body over as a stream, not `httpBody`.
    private func body(of request: URLRequest) throws -> [String: Any] {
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

    private func deleteBody() throws -> [String: Any] {
        let request = try XCTUnwrap(StubURLProtocol.recorded.last { $0.httpMethod == "DELETE" }, "no DELETE sent")
        XCTAssertEqual(request.url?.path, "/api/v1/me")
        XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer tok")
        return try body(of: request)
    }

    private func signedIn(_ me: String? = nil) async {
        store.write("tok")
        respond(["GET /api/v1/me": (200, me ?? meJSON())])
        await state.start()
        StubURLProtocol.recorded = []
    }

    // MARK: - The API call

    func testDeleteSendsTheConfirmationAndTheAppleCode() async throws {
        await signedIn()
        respond(["DELETE /api/v1/me": (200, #"{"ok":true}"#)])
        try await state.api.deleteAccount(appleAuthorizationCode: "c0de")

        let sent = try deleteBody()
        XCTAssertEqual(sent["confirm"] as? String, "DELETE")
        XCTAssertEqual(sent["appleAuthorizationCode"] as? String, "c0de")
    }

    /// No code: the key is left out, not sent as null. The server deletes
    /// all the same and records the revoke as `no_code` (ADR 0105).
    func testDeleteWithoutACodeLeavesTheKeyOut() async throws {
        await signedIn()
        respond(["DELETE /api/v1/me": (200, #"{"ok":true}"#)])
        try await state.api.deleteAccount(appleAuthorizationCode: nil)

        let sent = try deleteBody()
        XCTAssertEqual(sent["confirm"] as? String, "DELETE")
        XCTAssertNil(sent["appleAuthorizationCode"])
    }

    // MARK: - AppState

    /// Confirmed: the session, the phone's saved push token (the server
    /// deleted every device row with the account), any address shown, and
    /// the held Apple code all go; sign-in shows the deleted banner.
    func testAConfirmedDeletionSignsOutAndForgetsTheDevice() async throws {
        await signedIn()
        deviceTokens.token = "abcd1234"
        respond(["DELETE /api/v1/me": (200, #"{"ok":true}"#)])
        try await state.deleteAccount(appleAuthorizationCode: "c0de")

        XCTAssertEqual(state.phase, .signedOut)
        XCTAssertNil(store.read())
        XCTAssertNil(deviceTokens.token)
        XCTAssertNil(state.appleAuthorizationCode)
        XCTAssertEqual(state.signedOutNotice, DeleteCopy.deleted)
        XCTAssertEqual(state.screen, .signIn)
    }

    /// Not confirmed (offline, a server error): nothing is forgotten, so the
    /// app never says an account is gone that the server still holds.
    func testAnUnconfirmedDeletionKeepsEverything() async {
        await signedIn()
        deviceTokens.token = "abcd1234"
        respond(["DELETE /api/v1/me": (500, #"{"error":"server_error"}"#)])
        do {
            try await state.deleteAccount(appleAuthorizationCode: nil)
            XCTFail("expected a failure")
        } catch {}

        XCTAssertEqual(store.read(), "tok")
        XCTAssertEqual(deviceTokens.token, "abcd1234")
        XCTAssertEqual(state.me?.id, "persona_l1")
        XCTAssertNil(state.signedOutNotice)
    }

    /// The banner belongs to the deletion it reports, not to the next person.
    func testTheNextSignInClearsTheDeletedBanner() async throws {
        await signedIn()
        respond(["DELETE /api/v1/me": (200, #"{"ok":true}"#)])
        try await state.deleteAccount(appleAuthorizationCode: nil)

        respond(["GET /api/v1/me": (200, meJSON())])
        await state.signIn(token: "next")
        XCTAssertNil(state.signedOutNotice)
    }

    func testAPlainSignOutShowsNoDeletedBanner() async {
        await signedIn()
        respond(["POST /api/v1/auth/signout": (200, #"{"ok":true}"#)])
        await state.signOut()
        XCTAssertNil(state.signedOutNotice)
    }

    // MARK: - DeleteAccountModel

    private func model(_ reauth: FakeReauthorizer) -> DeleteAccountModel {
        DeleteAccountModel(appState: state, reauthorizer: reauth)
    }

    /// "Delete account" asks Apple for a fresh code and sends it (ADR 0041).
    func testDeletingSendsAFreshAppleCode() async throws {
        await signedIn()
        respond(["DELETE /api/v1/me": (200, #"{"ok":true}"#)])
        let reauth = FakeReauthorizer(.success("fresh-code"))
        let model = model(reauth)
        await model.delete()

        XCTAssertEqual(reauth.asked, 1)
        XCTAssertEqual(try deleteBody()["appleAuthorizationCode"] as? String, "fresh-code")
        XCTAssertEqual(state.phase, .signedOut)
    }

    /// Closing Apple's sheet is changing one's mind: nothing is sent.
    func testCancellingApplesSheetDeletesNothing() async {
        await signedIn()
        let model = model(FakeReauthorizer(.failure(ASAuthorizationError(.canceled))))
        await model.delete()

        XCTAssertFalse(calls.contains("DELETE /api/v1/me"))
        XCTAssertEqual(model.status, .idle)
        XCTAssertEqual(store.read(), "tok")
    }

    /// Apple failing (no Apple ID on the device, a network error) must not
    /// stand between a person and deleting: the deletion goes ahead without
    /// a code, and the server records the revoke it couldn't do (ADR 0105).
    func testAnAppleFailureStillDeletes() async throws {
        await signedIn()
        respond(["DELETE /api/v1/me": (200, #"{"ok":true}"#)])
        let model = model(FakeReauthorizer(.failure(ASAuthorizationError(.failed))))
        await model.delete()

        XCTAssertNil(try deleteBody()["appleAuthorizationCode"])
        XCTAssertEqual(state.phase, .signedOut)
    }

    /// The server refuses the owner (ADR 0105): her words, nothing forgotten.
    func testTheOwnerIsRefusedWithHerOwnLine() async {
        await signedIn(meJSON(name: "Yoyo", role: "OWNER", canInvite: false))
        respond(["DELETE /api/v1/me": (400, #"{"error":"owner_cannot_delete","message":"The studio owner's account can't be deleted in the app."}"#)])
        let model = model(FakeReauthorizer(.success("c")))
        await model.delete()

        XCTAssertEqual(model.status, .failed(DeleteCopy.ownerCannotDelete))
        XCTAssertEqual(store.read(), "tok")
    }

    func testAnyOtherFailureOffersATryAgain() async {
        await signedIn()
        respond(["DELETE /api/v1/me": (502, "<html>")])
        let model = model(FakeReauthorizer(.success("c")))
        await model.delete()

        XCTAssertEqual(model.status, .failed(DeleteCopy.failed))
        XCTAssertEqual(store.read(), "tok")
    }

    /// A removed member may delete (ADR 0074, 0105). There are no bookings
    /// to ask about at that stage, so none are asked for.
    func testARemovedPersonCanDeleteWithoutLoadingVisits() async throws {
        await signedIn(meJSON(stage: "removed", canInvite: false))
        respond(["DELETE /api/v1/me": (200, #"{"ok":true}"#)])
        let model = model(FakeReauthorizer(.success("c")))
        await model.load()
        XCTAssertEqual(model.visits, .unknown)
        XCTAssertTrue(calls.isEmpty, "asked for \(calls)")

        await model.delete()
        XCTAssertEqual(state.phase, .signedOut)
    }

    /// An active client's copy names their visit, in the studio's zone.
    func testAnActiveClientsVisitsAreLoadedForTheCopy() async {
        await signedIn()
        respond([
            "GET /api/v1/bookings": (200, """
            {"upcoming":[{"id":"b1","date":"2026-12-10","startMinute":630,"serviceName":"Gel","durationMinutes":60,
              "priceCents":4500,"status":"BOOKED","paid":false,"canPay":false,"canChange":true}],"past":[]}
            """),
            "GET /api/v1/studio": (200, """
            {"studioName":"Yoyo's","ownerName":"Yoyo","timezone":"America/Los_Angeles","dayStartMinute":600,
             "dayEndMinute":1080,"slotStepMinutes":30,"bookingWindowDays":28,"venmoHandle":null}
            """),
        ])
        let model = model(FakeReauthorizer(.success("c")))
        await model.load()

        XCTAssertEqual(
            model.message,
            "This cancels your upcoming visit (Thu 10 Dec), removes your details and messages, and signs you out. This can't be undone. People you invited keep their accounts."
        )
    }

    // MARK: - Legal links

    /// The website's pages, on the same host as the API (ADR 0110 §1).
    func testTheLegalLinksAreTheWebsitesPages() {
        let base = URL(string: "https://nailspa.example")!
        XCTAssertEqual(LegalLink.allCases.compactMap { $0.url(base: base)?.absoluteString }, [
            "https://nailspa.example/privacy", "https://nailspa.example/terms", "https://nailspa.example/support",
        ])
    }

    // MARK: - The name

    func testSavingANameSendsTheCleanNameAndShowsWhatTheServerKept() async throws {
        await signedIn()
        respond(["PATCH /api/v1/me": (200, meJSON(name: "Kara Smith"))])
        let model = AccountNameModel(appState: state)
        XCTAssertEqual(model.name, "Kara Lee")
        XCTAssertFalse(model.canSave, "nothing changed yet")

        model.name = "  Kara   Smith "
        XCTAssertTrue(model.canSave)
        await model.save()

        let request = try XCTUnwrap(StubURLProtocol.recorded.last)
        XCTAssertEqual(request.httpMethod, "PATCH")
        XCTAssertEqual(try body(of: request)["name"] as? String, "Kara Smith")
        XCTAssertEqual(state.me?.name, "Kara Smith")
        XCTAssertEqual(model.name, "Kara Smith")
        XCTAssertNil(model.problem)
        XCTAssertFalse(model.canSave)
    }

    /// The server's person-name rule, checked first so a refused name is
    /// never sent (src/lib/personName.ts).
    func testANameTheRuleRefusesIsNotSent() async {
        await signedIn()
        let model = AccountNameModel(appState: state)
        model.name = "www.example.com"
        await model.save()

        XCTAssertTrue(calls.isEmpty)
        XCTAssertEqual(model.problem, ErrorCopy.badName)
        XCTAssertEqual(state.me?.name, "Kara Lee")
    }

    func testAnEmptyNameAsksForOne() async {
        await signedIn()
        let model = AccountNameModel(appState: state)
        model.name = "   "
        await model.save()

        XCTAssertTrue(calls.isEmpty)
        XCTAssertEqual(model.problem, ErrorCopy.needsName)
    }

    func testTheServersRefusalShowsUnderTheField() async {
        await signedIn()
        respond(["PATCH /api/v1/me": (400, #"{"error":"bad_name"}"#)])
        let model = AccountNameModel(appState: state)
        model.name = "Kara Smith"
        await model.save()

        XCTAssertEqual(model.problem, ErrorCopy.badName)
        XCTAssertEqual(state.me?.name, "Kara Lee")
    }

    func testAFailedSaveKeepsWhatWasTyped() async {
        await signedIn()
        respond(["PATCH /api/v1/me": (502, "<html>")])
        let model = AccountNameModel(appState: state)
        model.name = "Kara Smith"
        await model.save()

        XCTAssertEqual(model.problem, AccountNameModel.saveFailed)
        XCTAssertEqual(model.name, "Kara Smith")
    }
}
