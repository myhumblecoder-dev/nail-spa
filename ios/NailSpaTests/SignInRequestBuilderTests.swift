import XCTest
@testable import NailSpa

/// What the app posts to `POST /api/v1/auth/apple` (src/lib/nativeSignIn.ts:
/// `{identityToken: string(1…10000), fullName?: string(≤200) | null}`).
final class SignInRequestBuilderTests: XCTestCase {
    private let jwt = "eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiIwMDEubmluYSJ9.c2ln"

    private func name(_ given: String?, _ family: String?) -> PersonNameComponents {
        var components = PersonNameComponents()
        components.givenName = given
        components.familyName = family
        return components
    }

    private func json(_ body: AppleSignInBody) throws -> [String: Any] {
        let data = try JSONEncoder().encode(body)
        return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    func testThePathIsTheAppleSignInRoute() {
        XCTAssertEqual(SignInRequestBuilder.applePath, "/api/v1/auth/apple")
    }

    /// Apple hands the identity token over as UTF-8 bytes of the JWT.
    func testTheIdentityTokenIsSentAsTheJWTString() throws {
        let body = try SignInRequestBuilder.apple(identityToken: Data(jwt.utf8), fullName: nil)
        XCTAssertEqual(body.identityToken, jwt)
    }

    func testAMissingIdentityTokenIsRefusedBeforeAnythingIsSent() {
        XCTAssertThrowsError(try SignInRequestBuilder.apple(identityToken: nil, fullName: nil)) { error in
            XCTAssertEqual(error as? SignInRequestBuilder.Problem, .missingIdentityToken)
        }
        XCTAssertThrowsError(try SignInRequestBuilder.apple(identityToken: Data(), fullName: nil)) { error in
            XCTAssertEqual(error as? SignInRequestBuilder.Problem, .missingIdentityToken)
        }
    }

    // MARK: - The name, which Apple gives only on the first authorization

    /// Scenario "Apple sends a name only once": first authorization.
    func testTheFirstAuthorizationSendsTheTokenAndTheFullName() throws {
        let body = try SignInRequestBuilder.apple(identityToken: Data(jwt.utf8), fullName: name("Nina", "Park"))
        let sent = try json(body)
        XCTAssertEqual(sent["identityToken"] as? String, jwt)
        XCTAssertEqual(sent["fullName"] as? String, "Nina Park")
        XCTAssertEqual(sent.count, 2)
    }

    /// Later sign-ins: Apple returns no name (nil, or components with every
    /// part empty). The body then has no `fullName` at all, so the server
    /// keeps the name it already has.
    func testALaterSignInWithoutANameSendsNoFullName() throws {
        for components in [nil, PersonNameComponents(), name(nil, nil), name("", ""), name("  ", "\n")] {
            let body = try SignInRequestBuilder.apple(identityToken: Data(jwt.utf8), fullName: components)
            XCTAssertNil(body.fullName, "\(String(describing: components))")
            let sent = try json(body)
            XCTAssertEqual(Array(sent.keys), ["identityToken"], "\(String(describing: components))")
        }
    }

    func testAGivenNameAloneIsSent() throws {
        let body = try SignInRequestBuilder.apple(identityToken: Data(jwt.utf8), fullName: name("Nina", nil))
        XCTAssertEqual(body.fullName, "Nina")
    }

    func testNamePartsAreTrimmed() throws {
        let body = try SignInRequestBuilder.apple(identityToken: Data(jwt.utf8), fullName: name(" Nina ", " Park "))
        XCTAssertEqual(body.fullName, "Nina Park")
    }

    /// The server refuses the whole sign-in (`400 invalid_request`) for a
    /// name over 200 characters. A name is optional and asked for again
    /// later, so it is dropped rather than costing the person their sign-in.
    func testANameTheServerWouldRefuseIsLeftOut() throws {
        let long = String(repeating: "a", count: 201)
        let body = try SignInRequestBuilder.apple(identityToken: Data(jwt.utf8), fullName: name(long, nil))
        XCTAssertNil(body.fullName)

        let limit = String(repeating: "a", count: 200)
        let kept = try SignInRequestBuilder.apple(identityToken: Data(jwt.utf8), fullName: name(limit, nil))
        XCTAssertEqual(kept.fullName, limit)
    }

    /// The server's limit is a JavaScript string length, which counts UTF-16
    /// units: 51 "👩🏽" (4 units each, one Swift Character) are 204 of them.
    func testTheLimitCountsAsTheServerDoes() throws {
        let emoji = String(repeating: "👩🏽", count: 51)
        XCTAssertEqual(emoji.count, 51)
        let body = try SignInRequestBuilder.apple(identityToken: Data(jwt.utf8), fullName: name(emoji, nil))
        XCTAssertNil(body.fullName)
    }
}
