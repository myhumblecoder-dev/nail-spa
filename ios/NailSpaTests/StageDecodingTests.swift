import XCTest
@testable import NailSpa

final class StageDecodingTests: XCTestCase {
    private func decode<T: Decodable>(_ type: T.Type, _ json: String) throws -> T {
        try JSONDecoder.api.decode(T.self, from: Data(json.utf8))
    }

    /// Every stage `admissionStage()` returns (architecture §2.5).
    func testDecodesEveryServerStage() throws {
        let cases: [(String, Stage)] = [
            ("needs_phone", .needsPhone),
            ("needs_terms", .needsTerms),
            ("needs_door", .needsDoor),
            ("request_pending", .requestPending),
            ("request_declined", .requestDeclined),
            ("active", .active),
            ("removed", .removed),
        ]
        for (raw, stage) in cases {
            XCTAssertEqual(try decode(Stage.self, "\"\(raw)\""), stage, raw)
        }
    }

    /// The server ships at once; the app takes days through review. A stage
    /// added server-side must not make `/me` undecodable on a live build.
    func testAnUnknownStageDecodesAsUnknown() throws {
        XCTAssertEqual(try decode(Stage.self, "\"needs_something_new\""), .unknown)
    }

    func testAnUnknownRoleDecodesAsUnknown() throws {
        XCTAssertEqual(try decode(Role.self, "\"OWNER\""), .owner)
        XCTAssertEqual(try decode(Role.self, "\"CLIENT\""), .client)
        XCTAssertEqual(try decode(Role.self, "\"STAFF\""), .unknown)
    }

    func testDecodesMe() throws {
        let me = try decode(Me.self, """
        {"id":"u_kara","name":"Kara Lee","role":"CLIENT","stage":"active","canInvite":true,
         "termsVersionRequired":2,"phoneMasked":"•••• 0142","isDemo":false,"futureField":1}
        """)
        XCTAssertEqual(me, Me(
            id: "u_kara", name: "Kara Lee", role: .client, stage: .active, canInvite: true,
            termsVersionRequired: 2, phoneMasked: "•••• 0142", isDemo: false
        ))
    }

    /// A freshly signed-in user has no name or phone yet.
    func testDecodesMeBeforePhoneAndTerms() throws {
        let me = try decode(Me.self, """
        {"id":"u_new","name":null,"role":"CLIENT","stage":"needs_phone","canInvite":false,
         "termsVersionRequired":1,"phoneMasked":null,"isDemo":false}
        """)
        XCTAssertNil(me.name)
        XCTAssertNil(me.phoneMasked)
        XCTAssertEqual(me.stage, .needsPhone)
    }

    /// `meDto` always sends `termsVersionRequired` (src/lib/dto.ts), so the
    /// model does not make every reader handle a nil that never comes.
    func testTermsVersionRequiredIsAlwaysANumber() throws {
        let me = try decode(Me.self, """
        {"id":"u_new","name":null,"role":"CLIENT","stage":"needs_terms","canInvite":false,
         "termsVersionRequired":3,"phoneMasked":"•••• 0104","isDemo":false}
        """)
        let version: Int = me.termsVersionRequired
        XCTAssertEqual(version, 3)
    }
}
