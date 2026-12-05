import AuthenticationServices
import XCTest
@testable import NailSpa

/// What happens after the Apple sheet closes (S4.5): the credential is
/// posted, the server's answer is adopted, and cancel or failure read calmly.
/// The sheet itself cannot run in the test runner, so these start from what
/// it hands back (`AppleCredential`, or the error).
@MainActor
final class AppleSignInTests: XCTestCase {
    private var store: InMemoryTokenStore!
    private var state: AppState!
    private var model: AppleSignInModel!

    private let jwt = "eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiIwMDEubmluYSJ9.c2ln"

    private func reply(stage: String, id: String = "u_nina", name: String = "Nina Park", token: String = "sess-nina") -> String {
        let nameJSON = name.isEmpty ? "null" : "\"\(name)\""
        return """
        {"token":"\(token)","expires":"2027-01-03T12:00:00.000Z",
         "me":{"id":"\(id)","name":\(nameJSON),"role":"CLIENT","stage":"\(stage)","canInvite":false,
               "termsVersionRequired":1,"isDemo":false}}
        """
    }

    override func setUp() async throws {
        try await super.setUp()
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StubURLProtocol.self]
        store = InMemoryTokenStore()
        state = AppState(
            baseURL: URL(string: "http://localhost:3000")!,
            tokenStore: store,
            session: URLSession(configuration: config),
            push: FakePushSystem(), deviceTokens: InMemoryDeviceTokenStore()
        )
        model = AppleSignInModel(appState: state)
    }

    override func tearDown() async throws {
        StubURLProtocol.handler = nil
        StubURLProtocol.recorded = []
        try await super.tearDown()
    }

    private func respond(_ status: Int, _ body: String) {
        StubURLProtocol.handler = { request in
            request.url?.path == "/api/v1/auth/apple" ? (status, Data(body.utf8)) : (404, Data())
        }
    }

    private var paths: [String] { StubURLProtocol.recorded.compactMap { $0.url?.path } }

    private func credential(name: PersonNameComponents? = nil, code: String? = "c0de") -> AppleCredential {
        AppleCredential(identityToken: Data(jwt.utf8), authorizationCode: code.map { Data($0.utf8) }, fullName: name)
    }

    /// URLProtocol hands the body over as a stream, not `httpBody`.
    private func sentBody() throws -> [String: Any] {
        let request = try XCTUnwrap(StubURLProtocol.recorded.first)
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

    // MARK: - Success

    func testSuccessPostsTheTokenAndNameAndAdoptsTheSession() async throws {
        respond(200, reply(stage: "needs_terms"))
        var nina = PersonNameComponents()
        nina.givenName = "Nina"
        nina.familyName = "Park"

        model.begin()
        XCTAssertEqual(model.status, .signingIn)
        await model.finish(.success(credential(name: nina)))

        let request = try XCTUnwrap(StubURLProtocol.recorded.first)
        XCTAssertEqual(request.httpMethod, "POST")
        XCTAssertEqual(request.value(forHTTPHeaderField: "Content-Type"), "application/json")
        let body = try sentBody()
        XCTAssertEqual(body["identityToken"] as? String, jwt)
        XCTAssertEqual(body["fullName"] as? String, "Nina Park")

        XCTAssertEqual(store.read(), "sess-nina")
        XCTAssertEqual(state.me?.stage, .needsTerms)
        XCTAssertEqual(model.status, .idle)
    }

    /// ADR 0078: the stage comes from the sign-in answer itself, with no
    /// second round trip to `/me`.
    func testTheStageIsTakenFromTheSignInAnswerWithoutLoadingMe() async {
        respond(200, reply(stage: "needs_terms"))
        await model.finish(.success(credential()))

        XCTAssertEqual(paths, ["/api/v1/auth/apple"])
        XCTAssertEqual(state.me?.stage, .needsTerms)
        XCTAssertEqual(state.screen, .terms)
        // Apple's name reached the server: the terms ask for nothing more.
        XCTAssertFalse(state.termsAsksName)
    }

    /// No phone step (ADR 0110): a sign-in with no name Apple could give
    /// lands straight on the terms, which ask for the name.
    func testWithoutANameTheTermsAskForOne() async {
        respond(200, reply(stage: "needs_terms", name: ""))
        await model.finish(.success(credential()))

        XCTAssertEqual(state.screen, .terms)
        XCTAssertTrue(state.termsAsksName)
        XCTAssertEqual(state.termsNamePrefill, "")
    }

    /// A blocked identity gets `200` with stage `removed` and a token that
    /// authenticates nothing (ADR 0078). The app shows the neutral screen
    /// the answer names, exactly as for a removed member.
    func testABlockedIdentityLandsOnTheNeutralScreen() async {
        respond(200, reply(stage: "removed", id: "", name: "", token: "random-unbacked"))
        await model.finish(.success(credential()))

        XCTAssertEqual(state.screen, .closed)
        XCTAssertEqual(model.status, .idle)
    }

    /// No session header on the sign-in itself: an older stored session must
    /// not be sent along, and a 401 for a bad Apple token must not sign out
    /// a session that is still good.
    func testTheSignInCallCarriesNoSessionAndA401KeepsTheOldOne() async throws {
        store.write("older")
        respond(401, #"{"error":"invalid_token"}"#)
        await model.finish(.success(credential()))

        let request = try XCTUnwrap(StubURLProtocol.recorded.first)
        XCTAssertNil(request.value(forHTTPHeaderField: "Authorization"))
        XCTAssertEqual(store.read(), "older")
        XCTAssertEqual(model.status, .failed(ErrorCopy.signInFailed))
    }

    // MARK: - The authorization code (ADR 0041)

    /// Kept for account deletion, in memory only: never the token store.
    func testTheAuthorizationCodeIsKeptInMemory() async {
        respond(200, reply(stage: "needs_terms"))
        await model.finish(.success(credential(code: "c0de-1")))

        XCTAssertEqual(state.appleAuthorizationCode, "c0de-1")
        XCTAssertEqual(store.read(), "sess-nina")
    }

    func testSignOutForgetsTheAuthorizationCode() async {
        respond(200, reply(stage: "needs_terms"))
        await model.finish(.success(credential(code: "c0de-1")))
        await state.signOut()

        XCTAssertNil(state.appleAuthorizationCode)
    }

    /// Another sign-in (a persona in Debug) is another account: the code
    /// from the Apple one must not travel with it.
    func testAnotherSignInForgetsTheAuthorizationCode() async {
        respond(200, reply(stage: "needs_terms"))
        await model.finish(.success(credential(code: "c0de-1")))
        await state.signIn(token: "persona-token")

        XCTAssertNil(state.appleAuthorizationCode)
    }

    /// A refused sign-in keeps no code: it belongs to no session we hold.
    func testAFailedSignInKeepsNoCode() async {
        respond(503, #"{"error":"sign_in_unavailable"}"#)
        await model.finish(.success(credential(code: "c0de-1")))

        XCTAssertNil(state.appleAuthorizationCode)
    }

    // MARK: - Cancel and failure

    /// Scenario "Cancelled sign-in": no error banner, nothing sent.
    func testCancellingTheSheetShowsNothingAndSendsNothing() async {
        model.begin()
        await model.finish(.failure(ASAuthorizationError(.canceled)))

        XCTAssertEqual(model.status, .idle)
        XCTAssertTrue(paths.isEmpty)
        XCTAssertEqual(state.phase, .launching)
    }

    func testAnAppleFailureShowsTheCalmLine() async {
        await model.finish(.failure(ASAuthorizationError(.failed)))
        XCTAssertEqual(model.status, .failed(ErrorCopy.signInFailed))
        XCTAssertTrue(paths.isEmpty)
    }

    /// In the Simulator with no Apple ID, Apple answers `.unknown`.
    func testAnUnknownAppleErrorShowsTheCalmLine() async {
        await model.finish(.failure(ASAuthorizationError(.unknown)))
        XCTAssertEqual(model.status, .failed(ErrorCopy.signInFailed))
    }

    func testACredentialWithoutATokenShowsTheCalmLineAndSendsNothing() async {
        await model.finish(.success(AppleCredential(identityToken: nil, authorizationCode: nil, fullName: nil)))
        XCTAssertEqual(model.status, .failed(ErrorCopy.signInFailed))
        XCTAssertTrue(paths.isEmpty)
    }

    func testAServerRefusalShowsTheCalmLineAndKeepsSignedOut() async {
        for (status, body) in [(401, #"{"error":"invalid_token"}"#), (503, #"{"error":"sign_in_unavailable"}"#),
                               (400, #"{"error":"invalid_request"}"#), (502, "<html>bad gateway</html>")] {
            respond(status, body)
            await model.finish(.success(credential()))
            XCTAssertEqual(model.status, .failed(ErrorCopy.signInFailed), "\(status)")
            XCTAssertNil(store.read(), "\(status)")
            XCTAssertNil(state.me, "\(status)")
        }
    }

    func testTheSignInLimitSaysToWait() async {
        respond(429, #"{"error":"too_many_attempts"}"#)
        await model.finish(.success(credential()))
        XCTAssertEqual(model.status, .failed(ErrorCopy.tooMany))
    }

    /// Trying again clears the last banner while the sheet is up.
    func testBeginningAgainClearsTheBanner() async {
        await model.finish(.failure(ASAuthorizationError(.failed)))
        model.begin()
        XCTAssertEqual(model.status, .signingIn)
        await model.finish(.failure(ASAuthorizationError(.canceled)))
        XCTAssertEqual(model.status, .idle)
    }
}
