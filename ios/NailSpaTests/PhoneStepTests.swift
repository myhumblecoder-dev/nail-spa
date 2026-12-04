import XCTest
@testable import NailSpa

// MARK: - Code entry

/// The 6-digit field (ux-design §7: `.oneTimeCode`): digits only, six at
/// most, and complete only at six, which is when it submits itself.
final class CodeEntryTests: XCTestCase {
    func testKeepsDigitsOnly() {
        XCTAssertEqual(CodeEntry.sanitize("12a3 4-5"), "12345")
        XCTAssertEqual(CodeEntry.sanitize(""), "")
    }

    /// A pasted or AutoFilled code longer than six keeps the first six.
    func testStopsAtSixDigits() {
        XCTAssertEqual(CodeEntry.sanitize("0000001"), "000000")
    }

    /// Only Western digits: the server's `codeShaped` is `\d` in JavaScript.
    func testIgnoresOtherScriptsDigits() {
        XCTAssertEqual(CodeEntry.sanitize("١٢٣456"), "456")
    }

    func testCompleteOnlyAtSix() {
        XCTAssertFalse(CodeEntry.isComplete("00000"))
        XCTAssertTrue(CodeEntry.isComplete("000000"))
    }
}

// MARK: - Resend cooldown

/// "Send a new one" after 30 s (epics S4.4), and never into a limit the
/// server is sure to refuse (architecture §8.1, ADR 0038): three sends to a
/// number in ten minutes, and ten minutes' rest after any `429`. The server
/// stays the authority; this only keeps an honest person from hitting it.
final class ResendCooldownTests: XCTestCase {
    private let t0 = Date(timeIntervalSince1970: 1_800_000_000)
    private let nina = "+15555550104"
    private let other = "+15555550199"

    func testNothingSentMeansNoWait() {
        XCTAssertEqual(ResendCooldown().secondsLeft(for: nina, now: t0), 0)
    }

    func testThirtySecondsAfterASend() {
        var cooldown = ResendCooldown()
        cooldown.recordSend(to: nina, at: t0)
        XCTAssertEqual(cooldown.secondsLeft(for: nina, now: t0), 30)
        XCTAssertEqual(cooldown.secondsLeft(for: nina, now: t0 + 29.2), 1)
        XCTAssertEqual(cooldown.secondsLeft(for: nina, now: t0 + 30), 0)
    }

    /// The server allows three sends to one number per ten minutes; a fourth
    /// waits until the first of them is ten minutes old.
    func testAFourthSendWaitsForTheWindow() {
        var cooldown = ResendCooldown()
        cooldown.recordSend(to: nina, at: t0)
        cooldown.recordSend(to: nina, at: t0 + 30)
        cooldown.recordSend(to: nina, at: t0 + 60)
        XCTAssertEqual(cooldown.secondsLeft(for: nina, now: t0 + 90), 510)
        XCTAssertEqual(cooldown.secondsLeft(for: nina, now: t0 + 600), 0)
    }

    /// Another number has its own sends, so going back to fix a typo is not
    /// held up by the 30 s meant for resending.
    func testAnotherNumberIsNotHeldUpBySendsToThisOne() {
        var cooldown = ResendCooldown()
        cooldown.recordSend(to: nina, at: t0)
        XCTAssertEqual(cooldown.secondsLeft(for: other, now: t0 + 1), 0)
    }

    /// A 429 may be the per-user or per-IP limit, so it holds every number.
    func testALimitHoldsEveryNumberForTenMinutes() {
        var cooldown = ResendCooldown()
        cooldown.recordLimited(at: t0)
        XCTAssertEqual(cooldown.secondsLeft(for: nina, now: t0), 600)
        XCTAssertEqual(cooldown.secondsLeft(for: other, now: t0 + 300), 300)
        XCTAssertEqual(cooldown.secondsLeft(for: other, now: t0 + 600), 0)
    }

    func testCountdownLabel() {
        XCTAssertEqual(ResendCooldown.label(secondsLeft: 0), "Send a new one")
        XCTAssertEqual(ResendCooldown.label(secondsLeft: 25), "Send a new one in 0:25")
        XCTAssertEqual(ResendCooldown.label(secondsLeft: 510), "Send a new one in 8:30")
    }
}

// MARK: - The phone step

/// `PhoneFlowModel` against a stubbed server: what it sends, and which
/// screen and copy each answer leads to. The code screen depends only on
/// what was typed, never on whose number it is (ADR 0037, 0069).
@MainActor
final class PhoneFlowModelTests: XCTestCase {
    private var model: PhoneFlowModel!
    private var clock = Date(timeIntervalSince1970: 1_800_000_000)
    private var verified: [PhoneCheckReply] = []
    private let routes = OnboardingStubs()

    private let meJSON = """
    {"id":"persona_newcomer","name":"Nina Park","role":"CLIENT","stage":"needs_terms","canInvite":false,
     "termsVersionRequired":1,"phoneMasked":"•••-•••-0104","isDemo":false}
    """

    override func setUp() async throws {
        try await super.setUp()
        routes.table = [
            "POST /api/v1/phone/start": (200, #"{"sent":true}"#),
            "POST /api/v1/phone/check": (200, #"{"me":\#(meJSON)}"#),
        ]
        routes.install()
        model = makeModel(name: "Nina")
    }

    override func tearDown() {
        StubURLProtocol.handler = nil
        StubURLProtocol.recorded = []
        super.tearDown()
    }

    private func makeModel(name: String?) -> PhoneFlowModel {
        PhoneFlowModel(api: OnboardingStubs.client(), name: name, now: { [unowned self] in clock }) { [unowned self] reply in
            verified.append(reply)
        }
    }

    private func posts(to path: String) -> [[String: Any]] {
        StubURLProtocol.recorded
            .filter { $0.url?.path == path && $0.httpMethod == "POST" }
            .compactMap(OnboardingStubs.json)
    }

    private func toCodeScreen(_ number: String = "555 555 0104") async {
        model.name = "Nina Park"
        model.number = number
        await model.sendCode()
    }

    // MARK: Details

    func testTheNameStartsAsTheServerHasIt() {
        XCTAssertEqual(model.name, "Nina")
        XCTAssertEqual(makeModel(name: nil).name, "")
    }

    func testTheNumberFormatsAsItIsTyped() {
        model.number = "5555550104"
        XCTAssertEqual(model.number, "555 555 0104")
    }

    func testSendCodePostsE164AndShowsTheCodeScreen() async {
        await toCodeScreen("(555) 555-0104")
        XCTAssertEqual(posts(to: "/api/v1/phone/start").map { $0["phone"] as? String }, ["+15555550104"])
        XCTAssertEqual(model.step, .code(phone: "+15555550104"))
        XCTAssertNil(model.problem)
    }

    /// Rae's number (removed and blocked) gets the same `{sent: true}` and
    /// so the same screen as anyone's: the app has nothing to tell apart.
    func testEveryWellFormedNumberGetsTheSameCodeScreen() async {
        await toCodeScreen("555 555 0105")
        XCTAssertEqual(model.step, .code(phone: "+15555550105"))
        XCTAssertNil(model.problem)
    }

    /// Lenient: any 2xx is a send, whatever its body says.
    func testAnyAcceptedReplyIsASend() async {
        routes["POST /api/v1/phone/start"] = (200, "{}")
        await toCodeScreen()
        XCTAssertEqual(model.step, .code(phone: "+15555550104"))
    }

    func testANumberTheServerWouldRefuseIsNeverSent() async {
        model.number = "555 555 010"
        await model.sendCode()
        XCTAssertTrue(posts(to: "/api/v1/phone/start").isEmpty)
        XCTAssertEqual(model.step, .details)
        XCTAssertEqual(model.problem?.message, "Enter a US mobile number, like 555 555 0123.")
    }

    /// The name is checked before the code is sent, so nobody gets a text
    /// only to be refused at the code.
    func testANameTheServerWouldRefuseStopsTheSend() async {
        model.name = "Nina 2"
        model.number = "555 555 0104"
        await model.sendCode()
        XCTAssertTrue(posts(to: "/api/v1/phone/start").isEmpty)
        XCTAssertEqual(model.problem?.message, "Enter your name in letters, up to 60 characters.")
    }

    func testALimitOnSendSaysSlowDownAndWaits() async {
        routes["POST /api/v1/phone/start"] = (429, #"{"error":"too_many_codes"}"#)
        await toCodeScreen()
        XCTAssertEqual(model.step, .details)
        XCTAssertEqual(model.problem?.next, .wait)
        XCTAssertEqual(model.resendSecondsLeft, 600)
        // Sending again before then is not even tried.
        await model.sendCode()
        XCTAssertEqual(posts(to: "/api/v1/phone/start").count, 1)
    }

    // MARK: Code

    func testTheCodeSubmitsItselfAtSixDigits() async {
        await toCodeScreen()
        await model.typed(code: "00000")
        XCTAssertTrue(posts(to: "/api/v1/phone/check").isEmpty)

        await model.typed(code: "000000")
        let body = posts(to: "/api/v1/phone/check")
        XCTAssertEqual(body.count, 1)
        XCTAssertEqual(body.first?["phone"] as? String, "+15555550104")
        XCTAssertEqual(body.first?["code"] as? String, "000000")
        XCTAssertEqual(body.first?["name"] as? String, "Nina Park")
        XCTAssertEqual(verified.count, 1)
        XCTAssertNil(verified.first?.token)
    }

    func testTheCodeFieldTakesDigitsOnly() async {
        await toCodeScreen()
        await model.typed(code: "12ab")
        XCTAssertEqual(model.code, "12")
    }

    func testAWrongCodeSaysSoAndClearsTheField() async {
        routes["POST /api/v1/phone/check"] = (400, #"{"error":"bad_code","message":"x"}"#)
        await toCodeScreen()
        await model.typed(code: "111111")
        XCTAssertEqual(model.problem?.message, "That code didn't work. Check the text and try again.")
        XCTAssertEqual(model.code, "")
        XCTAssertEqual(model.step, .code(phone: "+15555550104"))
        XCTAssertTrue(verified.isEmpty)
    }

    /// Typing resumes after a wrong code: the next six digits submit again.
    func testTheNextCodeAfterAWrongOneSubmits() async {
        routes["POST /api/v1/phone/check"] = (400, #"{"error":"bad_code"}"#)
        await toCodeScreen()
        await model.typed(code: "111111")
        routes["POST /api/v1/phone/check"] = (200, #"{"me":\#(meJSON)}"#)
        await model.typed(code: "000000")
        XCTAssertEqual(posts(to: "/api/v1/phone/check").count, 2)
        XCTAssertEqual(verified.count, 1)
        XCTAssertNil(model.problem)
    }

    func testAnExpiredCodeOffersANewOne() async {
        routes["POST /api/v1/phone/check"] = (400, #"{"error":"code_expired"}"#)
        await toCodeScreen()
        await model.typed(code: "000000")
        XCTAssertEqual(model.problem, OnboardingProblem(message: "That code has expired.", next: .resend))
    }

    /// A refusal about the number itself goes back to the number field.
    func testANumberAlreadyLinkedGoesBackToTheNumber() async {
        routes["POST /api/v1/phone/check"] = (409, #"{"error":"phone_in_use"}"#)
        await toCodeScreen()
        await model.typed(code: "000000")
        XCTAssertEqual(model.step, .details)
        XCTAssertEqual(model.number, "555 555 0104")
        XCTAssertEqual(model.problem?.next, .editNumber)
    }

    /// An account link (ADR 0031) re-issues the session: the reply's token
    /// is handed on, for AppState to store before it reloads `/me`.
    func testALinkHandsOnTheNewToken() async {
        routes["POST /api/v1/phone/check"] = (200, #"{"token":"member-session","expires":"2027-01-01T00:00:00.000Z","me":\#(meJSON)}"#)
        await toCodeScreen()
        await model.typed(code: "000000")
        XCTAssertEqual(verified.first?.token, "member-session")
    }

    // MARK: Resend

    func testResendWaitsThirtySecondsThenSendsAgain() async {
        await toCodeScreen()
        XCTAssertEqual(model.resendSecondsLeft, 30)
        await model.resend()
        XCTAssertEqual(posts(to: "/api/v1/phone/start").count, 1, "too soon: not sent")

        clock += 30
        XCTAssertEqual(model.resendSecondsLeft, 0)
        await model.resend()
        XCTAssertEqual(posts(to: "/api/v1/phone/start").map { $0["phone"] as? String }, ["+15555550104", "+15555550104"])
        XCTAssertEqual(model.resendSecondsLeft, 30)
        XCTAssertEqual(model.notice, "We sent a new code.")
    }

    func testUseADifferentNumberGoesBackWithTheNumberKept() async {
        await toCodeScreen()
        await model.typed(code: "12")
        model.useDifferentNumber()
        XCTAssertEqual(model.step, .details)
        XCTAssertEqual(model.number, "555 555 0104")
        XCTAssertEqual(model.code, "")
    }
}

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
     "termsVersionRequired":1,"phoneMasked":"•••-•••-0104","isDemo":false}
    """

    override func setUp() async throws {
        try await super.setUp()
        routes.table = [
            "/api/v1/terms": (200, v1),
            "POST /api/v1/terms/accept": (200, meJSON),
        ]
        routes.install()
        model = TermsModel(api: OnboardingStubs.client()) { [unowned self] in refreshes += 1 }
    }

    override func tearDown() {
        StubURLProtocol.handler = nil
        StubURLProtocol.recorded = []
        super.tearDown()
    }

    private var acceptBodies: [[String: Any]] {
        StubURLProtocol.recorded
            .filter { $0.url?.path == "/api/v1/terms/accept" && $0.httpMethod == "POST" }
            .compactMap(OnboardingStubs.json)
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

    /// Out of order (no verified phone): the stage is the server's to say.
    func testNeedsPhoneReloadsMe() async {
        await model.load()
        routes["POST /api/v1/terms/accept"] = (409, #"{"error":"needs_phone"}"#)
        await model.agree()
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
}

// MARK: - Decoding and the session

final class OnboardingDecodingTests: XCTestCase {
    /// Older or newer servers: missing link fields fall back to the website's paths.
    func testTermsDecodeLeniently() throws {
        let terms = try JSONDecoder.api.decode(Terms.self, from: Data(#"{"version":3,"studioTerms":"Hi","extra":true}"#.utf8))
        XCTAssertEqual(terms.version, 3)
        XCTAssertEqual(terms.platformTermsUrl, "/terms")
        XCTAssertEqual(terms.privacyUrl, "/privacy")
    }

    func testAPhoneCheckReplyWithoutATokenIsTheSameSession() throws {
        let reply = try JSONDecoder.api.decode(PhoneCheckReply.self, from: Data(#"{"me":{"id":"x"}}"#.utf8))
        XCTAssertNil(reply.token)
    }
}

@MainActor
final class PhoneVerifiedSessionTests: XCTestCase {
    override func tearDown() {
        StubURLProtocol.handler = nil
        StubURLProtocol.recorded = []
        super.tearDown()
    }

    /// epics S4.4: a new token from `phone/check` replaces the stored one,
    /// and `/me` is reloaded with it.
    func testANewTokenReplacesTheSessionAndReloadsMe() async {
        let store = InMemoryTokenStore(token: "newcomer-session")
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StubURLProtocol.self]
        let state = AppState(baseURL: URL(string: "http://localhost:3000")!, tokenStore: store, session: URLSession(configuration: config))
        StubURLProtocol.handler = { _ in
            (200, Data(#"{"id":"persona_l1","name":"Kara Lee","role":"CLIENT","stage":"active","canInvite":true,"termsVersionRequired":1,"phoneMasked":null,"isDemo":false}"#.utf8))
        }

        await state.phoneVerified(PhoneCheckReply(token: "member-session"))

        XCTAssertEqual(store.read(), "member-session")
        XCTAssertEqual(StubURLProtocol.recorded.last?.url?.path, "/api/v1/me")
        XCTAssertEqual(StubURLProtocol.recorded.last?.value(forHTTPHeaderField: "Authorization"), "Bearer member-session")
        XCTAssertEqual(state.me?.id, "persona_l1")
    }

    func testNoTokenKeepsTheSessionAndReloadsMe() async {
        let store = InMemoryTokenStore(token: "newcomer-session")
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StubURLProtocol.self]
        let state = AppState(baseURL: URL(string: "http://localhost:3000")!, tokenStore: store, session: URLSession(configuration: config))
        StubURLProtocol.handler = { _ in
            (200, Data(#"{"id":"persona_newcomer","name":"Nina Park","role":"CLIENT","stage":"needs_terms","canInvite":false,"termsVersionRequired":1,"phoneMasked":null,"isDemo":false}"#.utf8))
        }

        await state.phoneVerified(PhoneCheckReply(token: nil))

        XCTAssertEqual(store.read(), "newcomer-session")
        XCTAssertEqual(state.screen, .terms)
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
