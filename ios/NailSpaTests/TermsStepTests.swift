import XCTest
@testable import NailSpa

// MARK: - Terms

/// The terms step (ADR 0034): shows the server's current version, accepts
/// that version, and on `terms_changed` shows the newer text instead.
@MainActor
final class TermsModelTests: XCTestCase {
    private var model: TermsModel!
    private var refreshes = 0
    private let routes = OnboardingStubs()

    private let v1 = #"{"version":1,"studioTerms":"Be kind.","platformTermsUrl":"/terms","privacyUrl":"/privacy"}"#
    private let v2 = #"{"version":2,"studioTerms":"Be kind. Cancel by the evening before.","platformTermsUrl":"/terms","privacyUrl":"/privacy"}"#
    private let meJSON = """
    {"id":"persona_newcomer","name":"Nina Park","role":"CLIENT","stage":"needs_door","canInvite":false,
     "termsVersionRequired":1,"isDemo":false}
    """

    override func setUp() async throws {
        try await super.setUp()
        routes.table = [
            "/api/v1/terms": (200, v1),
            "POST /api/v1/terms/accept": (200, meJSON),
            "PATCH /api/v1/me": (200, meJSON),
        ]
        routes.install()
        model = makeModel(asksName: false, name: "Nina Park")
    }

    override func tearDown() {
        StubURLProtocol.handler = nil
        StubURLProtocol.recorded = []
        super.tearDown()
    }

    private func makeModel(asksName: Bool, name: String) -> TermsModel {
        TermsModel(api: OnboardingStubs.client(), asksName: asksName, name: name) { [unowned self] in refreshes += 1 }
    }

    private func bodies(_ method: String, _ path: String) -> [[String: Any]] {
        StubURLProtocol.recorded
            .filter { $0.url?.path == path && $0.httpMethod == method }
            .compactMap(OnboardingStubs.json)
    }

    private var acceptBodies: [[String: Any]] { bodies("POST", "/api/v1/terms/accept") }
    private var nameBodies: [[String: Any]] { bodies("PATCH", "/api/v1/me") }
    /// The order the calls went out in, as "METHOD /path".
    private var calls: [String] {
        StubURLProtocol.recorded.map { "\($0.httpMethod ?? "GET") \($0.url?.path ?? "")" }
    }

    func testLoadsTheCurrentTerms() async {
        await model.load()
        XCTAssertEqual(model.terms?.version, 1)
        XCTAssertEqual(model.terms?.studioTerms, "Be kind.")
    }

    func testAgreeAcceptsTheVersionShownThenReloadsMe() async {
        await model.load()
        await model.agree()
        XCTAssertEqual(acceptBodies.map { $0["version"] as? Int }, [1])
        XCTAssertEqual(refreshes, 1)
    }

    /// The text changed while it was on screen: show the new text and its
    /// version, and accept nothing until the person agrees to that one.
    func testTermsChangedReloadsTheNewerText() async {
        await model.load()
        routes["POST /api/v1/terms/accept"] = (409, #"{"error":"terms_changed","version":2}"#)
        routes["/api/v1/terms"] = (200, v2)
        await model.agree()
        XCTAssertEqual(model.terms?.version, 2)
        XCTAssertEqual(model.terms?.studioTerms, "Be kind. Cancel by the evening before.")
        XCTAssertEqual(model.problem, "The terms were just updated. Please read them again.")
        XCTAssertEqual(refreshes, 0)

        routes["POST /api/v1/terms/accept"] = (200, meJSON)
        await model.agree()
        XCTAssertEqual(acceptBodies.map { $0["version"] as? Int }, [1, 2])
        XCTAssertEqual(refreshes, 1)
    }

    func testAFailedLoadOffersARetry() async {
        routes["/api/v1/terms"] = (500, "oops")
        await model.load()
        XCTAssertNil(model.terms)
        XCTAssertEqual(model.problem, "Something went wrong on our side. Please try again.")
    }

    /// Links resolve against the API host, which also serves the website.
    func testLinksResolveAgainstTheServer() async throws {
        await model.load()
        let terms = try XCTUnwrap(model.terms)
        let base = URL(string: "http://localhost:3000")!
        XCTAssertEqual(terms.platformTermsURL(base: base)?.absoluteString, "http://localhost:3000/terms")
        XCTAssertEqual(terms.privacyURL(base: base)?.absoluteString, "http://localhost:3000/privacy")
    }

    // MARK: Name (ADR 0110, ux-design §4.2a)

    /// Apple gave a name: no field, and the name is never sent again.
    func testWithANameTheTermsAloneAreAccepted() async {
        XCTAssertFalse(model.asksName)
        await model.load()
        await model.agree()
        XCTAssertEqual(calls, ["GET /api/v1/terms", "POST /api/v1/terms/accept"])
    }

    /// No name on the server: the field shows, prefilled with what the app
    /// was given, and the name is saved before the terms are accepted.
    func testANamelessPersonSavesTheirNameBeforeAccepting() async {
        model = makeModel(asksName: true, name: "")
        XCTAssertTrue(model.asksName)
        XCTAssertEqual(model.name, "")
        await model.load()
        model.name = "  Nina   Park "
        await model.agree()

        XCTAssertEqual(calls, ["GET /api/v1/terms", "PATCH /api/v1/me", "POST /api/v1/terms/accept"])
        // Cleaned the way the server cleans it (src/lib/personName.ts).
        XCTAssertEqual(nameBodies.map { $0["name"] as? String }, ["Nina Park"])
        XCTAssertNil(model.nameProblem)
        XCTAssertEqual(refreshes, 1)
    }

    func testTheFieldIsPrefilledWithTheNameGiven() {
        model = makeModel(asksName: true, name: "Nina")
        XCTAssertEqual(model.name, "Nina")
    }

    /// Required: an empty field sends nothing and says so under the field.
    func testAnEmptyNameSendsNothing() async {
        model = makeModel(asksName: true, name: "")
        await model.load()
        model.name = "   "
        await model.agree()

        XCTAssertEqual(calls, ["GET /api/v1/terms"])
        XCTAssertEqual(model.nameProblem, "Enter your name to continue.")
        XCTAssertEqual(refreshes, 0)
    }

    /// The server's person-name rule, checked first so it is never sent.
    func testANameTheServerWouldRefuseIsNeverSent() async {
        model = makeModel(asksName: true, name: "")
        await model.load()
        model.name = "Visit evil.example"
        await model.agree()

        XCTAssertEqual(calls, ["GET /api/v1/terms"])
        XCTAssertEqual(model.nameProblem, "Enter your name in letters, up to 60 characters.")
    }

    /// `400 bad_name` shows inline under the field, and nothing is accepted.
    func testBadNameFromTheServerShowsUnderTheField() async {
        model = makeModel(asksName: true, name: "")
        await model.load()
        routes["PATCH /api/v1/me"] = (400, #"{"error":"bad_name","message":"Enter your name in letters, up to 60 characters."}"#)
        model.name = "Nina"
        await model.agree()

        XCTAssertEqual(model.nameProblem, "Enter your name in letters, up to 60 characters.")
        XCTAssertNil(model.problem)
        XCTAssertTrue(acceptBodies.isEmpty)
        XCTAssertEqual(refreshes, 0)
    }

    /// `409 needs_name` (the app thought there was a name): back to the
    /// field, prefilled, with nothing accepted. The next agree saves the
    /// name first and goes on.
    func testNeedsNameShowsTheFieldAndTheNextAgreeSavesIt() async {
        await model.load()
        routes["POST /api/v1/terms/accept"] = (409, #"{"error":"needs_name"}"#)
        await model.agree()

        XCTAssertTrue(model.asksName)
        XCTAssertEqual(model.name, "Nina Park")
        XCTAssertEqual(model.nameProblem, "Enter your name to continue.")
        XCTAssertNil(model.problem, "a missing name is not a server failure")
        XCTAssertEqual(refreshes, 0)

        routes["POST /api/v1/terms/accept"] = (200, meJSON)
        await model.agree()
        XCTAssertEqual(nameBodies.map { $0["name"] as? String }, ["Nina Park"])
        XCTAssertEqual(calls.suffix(2), ["PATCH /api/v1/me", "POST /api/v1/terms/accept"])
        XCTAssertNil(model.nameProblem)
        XCTAssertEqual(refreshes, 1)
    }

    /// A name already saved is not sent twice when only the accept failed.
    func testASavedNameIsNotSentAgainAfterTermsChanged() async {
        model = makeModel(asksName: true, name: "")
        await model.load()
        routes["POST /api/v1/terms/accept"] = (409, #"{"error":"terms_changed","version":2}"#)
        routes["/api/v1/terms"] = (200, v2)
        model.name = "Nina Park"
        await model.agree()
        routes["POST /api/v1/terms/accept"] = (200, meJSON)
        await model.agree()

        XCTAssertEqual(nameBodies.count, 1)
        XCTAssertEqual(acceptBodies.map { $0["version"] as? Int }, [1, 2])
        XCTAssertEqual(refreshes, 1)
    }

    /// The connection failed on the name: a generic line, try again.
    func testAFailedNameSaveIsGeneric() async {
        model = makeModel(asksName: true, name: "")
        await model.load()
        routes["PATCH /api/v1/me"] = (500, "oops")
        model.name = "Nina"
        await model.agree()

        XCTAssertEqual(model.problem, "Something went wrong on our side. Please try again.")
        XCTAssertTrue(acceptBodies.isEmpty)
    }
}

// MARK: - The name request (409 needs_name past the terms)

/// A join request (or an invite redeem) answered `409 needs_name`: only a
/// row that accepted the terms before they needed a name gets there. The app
/// sends the person back to the name field on the terms screen, and once
/// that is done the stage's own screen is back (ADR 0110).
@MainActor
final class NameRequestTests: XCTestCase {
    private let routes = OnboardingStubs()
    private var state: AppState!

    private func me(_ stage: String, name: String? = nil) -> String {
        let name = name.map { "\"\($0)\"" } ?? "null"
        return #"{"id":"u_old","name":\#(name),"role":"CLIENT","stage":"\#(stage)","canInvite":false,"termsVersionRequired":1,"isDemo":false}"#
    }

    override func setUp() async throws {
        try await super.setUp()
        routes.table = ["/api/v1/me": (200, me("needs_door"))]
        routes.install()
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StubURLProtocol.self]
        state = AppState(
            baseURL: URL(string: "http://localhost:3000")!,
            tokenStore: InMemoryTokenStore(token: "session-old"),
            session: URLSession(configuration: config),
            push: FakePushSystem(), deviceTokens: InMemoryDeviceTokenStore()
        )
        await state.start()
    }

    override func tearDown() {
        StubURLProtocol.handler = nil
        StubURLProtocol.recorded = []
        super.tearDown()
    }

    func testTheDoorShowsTheJoinForm() {
        XCTAssertEqual(state.screen, .join)
        XCTAssertNil(state.nameRequest)
    }

    func testAskingForANameShowsTheTermsWithTheField() {
        state.askForName(prefill: "Nina Park")
        XCTAssertEqual(state.screen, .terms)
        XCTAssertTrue(state.termsAsksName)
        // What she typed on the join form, since the server holds none.
        XCTAssertEqual(state.termsNamePrefill, "Nina Park")
    }

    func testFinishingTheTermsGoesBackToTheStagesScreen() async {
        state.askForName(prefill: "Nina Park")
        routes["/api/v1/me"] = (200, me("needs_door", name: "Nina Park"))
        await state.finishedTerms()

        XCTAssertNil(state.nameRequest)
        XCTAssertEqual(state.screen, .join)
        XCTAssertEqual(state.me?.name, "Nina Park")
    }

    func testSigningOutForgetsTheRequest() async {
        routes["POST /api/v1/auth/signout"] = (200, #"{"ok":true}"#)
        state.askForName(prefill: nil)
        await state.signOut()
        XCTAssertNil(state.nameRequest)
    }

    func testAnotherSignInForgetsTheRequest() async {
        state.askForName(prefill: nil)
        await state.signIn(token: "persona-token")
        XCTAssertNil(state.nameRequest)
        XCTAssertEqual(state.screen, .join)
    }

    /// The terms screen at needs_terms asks for a name only when the server
    /// holds none, and is prefilled with any it holds.
    func testTheTermsAskForANameOnlyWhenTheServerHoldsNone() async {
        routes["/api/v1/me"] = (200, me("needs_terms"))
        await state.refresh()
        XCTAssertEqual(state.screen, .terms)
        XCTAssertTrue(state.termsAsksName)
        XCTAssertEqual(state.termsNamePrefill, "")

        routes["/api/v1/me"] = (200, me("needs_terms", name: "Nina"))
        await state.refresh()
        XCTAssertFalse(state.termsAsksName)
        XCTAssertEqual(state.termsNamePrefill, "Nina")
    }
}

// MARK: - Decoding

final class OnboardingDecodingTests: XCTestCase {
    /// Older or newer servers: missing link fields fall back to the website's paths.
    func testTermsDecodeLeniently() throws {
        let terms = try JSONDecoder.api.decode(Terms.self, from: Data(#"{"version":3,"studioTerms":"Hi","extra":true}"#.utf8))
        XCTAssertEqual(terms.version, 3)
        XCTAssertEqual(terms.platformTermsUrl, "/terms")
        XCTAssertEqual(terms.privacyUrl, "/privacy")
    }
}

// MARK: - Helpers

/// Method + path → (status, body), read on URLSession's thread. GETs are
/// keyed by path alone, other methods as "POST /path".
final class OnboardingStubs: @unchecked Sendable {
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

    func install() {
        StubURLProtocol.handler = { [self] request in
            let method = request.httpMethod ?? "GET"
            let key = (method == "GET" ? "" : "\(method) ") + (request.url?.path ?? "")
            let (status, body) = self[key] ?? (404, #"{"error":"not_found"}"#)
            return (status, Data(body.utf8))
        }
    }

    static func client(token: String = "session-abc") -> APIClient {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StubURLProtocol.self]
        return APIClient(
            baseURL: URL(string: "http://localhost:3000")!,
            session: URLSession(configuration: config),
            tokenStore: InMemoryTokenStore(token: token)
        )
    }

    static func json(_ request: URLRequest) -> [String: Any]? {
        guard let data = request.httpBody ?? request.httpBodyStream.map(read) else { return nil }
        return try? JSONSerialization.jsonObject(with: data) as? [String: Any]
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
}
