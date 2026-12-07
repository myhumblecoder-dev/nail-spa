import Foundation
import Security
import XCTest

/// A brand-new person with an Apple ID of their own, for the invite UI tests
/// (S6.3, ADR 0109).
///
/// Every persona is spoken for: Nina (the one newcomer) is taken through her
/// onboarding and her join request by OnboardingUITests and
/// RequestPendingUITests, and Priya's request must stay as seeded. These tests need people nobody has admitted yet,
/// so they make one per role: an Apple ID token for a random `sub`, signed
/// with the repo's dev test key, which the local server accepts only through
/// the dev-only `AUTH_JWKS_OVERRIDE` (ADR 0080, `.env.example`). The app gets
/// the same `sub` through develop's `-DevAppleIdentityToken`, so the shipping
/// Sign in with Apple code runs; the tests use their own API session for
/// set-up and for `delete()`, which removes the person at the end.
///
/// There is no phone step (S3, ADR 0110): a new sign-in starts at the terms.
/// The terms can be accepted only once there is a name (`409 needs_name`),
/// so each person signs up with Apple's first-authorisation name and the
/// terms screen asks for nothing. `UITestAppleNewcomer` covers the person
/// Apple gave no name.
struct UITestNewcomer {
    let sub: String
    /// Apple's `fullName`, given at the first sign-in: the person's name.
    let name: String
    /// This test's own API session, for set-up and clean-up.
    let token: String

    var api: UITestAPI { UITestAPI(token: token) }

    /// `AUTH_APPLE_BUNDLE_ID` in `.env.example`: the app's bundle id.
    private static let appleAudience = "dev.myhumblecoder.nailspa"

    /// `name` must pass the person-name rule, or the server keeps none.
    static func signUp(name: String, file: StaticString = #filePath, line: UInt = #line) throws -> UITestNewcomer {
        let sub = "uitest-\(UUID().uuidString.lowercased())"
        let identityToken = try UITestIdentityToken.apple(sub: sub, audience: appleAudience)
        let reply = try UITestAPI.anonymous(
            "POST", "/api/v1/auth/apple", body: ["identityToken": identityToken, "fullName": name]
        )
        guard reply.status == 200, let token = reply.json["token"] as? String else {
            XCTFail(
                "Apple sign-in for a new person got \(reply.status) \(reply.json). Is AUTH_JWKS_OVERRIDE from .env.example in .env.local (ADR 0080)?",
                file: file, line: line
            )
            throw UITestNewcomerError.signInFailed
        }
        let me = reply.json["me"] as? [String: Any]
        XCTAssertEqual(me?["name"] as? String, name, "the server kept no name for \(name)", file: file, line: line)
        return UITestNewcomer(sub: sub, name: name, token: token)
    }

    /// A fresh ID token for the same person, for the app to sign in with.
    func appleIdentityToken() throws -> String {
        try UITestIdentityToken.apple(sub: sub, audience: Self.appleAudience)
    }

    /// Terms and the redeem through the API, as the app would do them: for a
    /// test that needs an invite already used.
    func acceptThroughTheAPI(code: String) throws {
        try acceptTermsThroughTheAPI()
        try expect(api.call("POST", "/api/v1/invites/redeem", body: ["code": code]), 200, "invites/redeem")
    }

    /// The terms only: the person is then at the door (needs_door).
    func acceptTermsThroughTheAPI() throws {
        let terms = try api.call("GET", "/api/v1/terms")
        let version = try XCTUnwrap(terms.json["version"] as? Int, "no terms version in \(terms.json)")
        try expect(api.call("POST", "/api/v1/terms/accept", body: ["version": version]), 200, "terms/accept")
    }

    /// A join request as the form would send it (ADR 0003), after the
    /// terms. With the seed's phrase and names that match no member, it is
    /// a real request that stays CONFIRMING and asks nobody.
    func requestToJoinThroughTheAPI(phrase: String = "babycakes", knownMembers: [String]) throws {
        try acceptTermsThroughTheAPI()
        try expect(
            api.call("POST", "/api/v1/join-request", body: ["phrase": phrase, "name": name, "knownMembers": knownMembers]),
            202, "join-request"
        )
    }

    /// Deletes the account (ADR 0040), so test people don't pile up in
    /// Yoyo's client list on the developer's database.
    func delete() {
        _ = try? api.call("DELETE", "/api/v1/me", body: ["confirm": "DELETE"])
    }

    private func expect(_ reply: (status: Int, json: [String: Any]), _ status: Int, _ what: String) throws {
        if reply.status != status {
            XCTFail("\(what): \(reply.status) \(reply.json)")
            throw UITestNewcomerError.setUpFailed(what)
        }
    }
}

enum UITestNewcomerError: Error {
    case signInFailed
    case setUpFailed(String)
}

/// RS256 ID tokens signed with `src/lib/identity.testkit.ts`'s test key: the
/// same JWK, public in the repo on purpose and worthless wherever the
/// override is off (ADR 0080). Test target only; never in the app.
enum UITestIdentityToken {
    private static let kid = "nail-spa-testkit-1"

    // TEST_PRIVATE_JWK in src/lib/identity.testkit.ts.
    private static let jwk: [String: String] = [
        "n": "s5kssS72LVRE_XPVAwP9k01q4s8PJvQvDg13i1grH8bPDBIbALveyrykUHD8_5eanD0cguqBel_wwIEPIiBIrlEPKX3ElI8KoKwfl_hJLjGmRl1ycMJc8Hj2KZoZyAJzajhGeq_-xGrRwo49oUCBOQMjyk3irkNnO8BqYoSFULGwtDOrKIbrrPJjjsJoid1_Qw13JR5Ly2iWM8qNMgfEt9yq1MyB4KR7mpZ_bZT-OjnNxRvebd4vRGnuCP-Cb1s9vU6MU3pDVf4gB9IXQN-8RpqeJ2Qnj_oEaBUSpSGltq21_N_wlKBJ4u3E5oq2SLpwRic1uVcSk8fGgNfcU7dhrQ",
        "e": "AQAB",
        "d": "C1gL-h8Qvpk5iFbGKBwa6rBzpWLVvqyiwjz4hY0qoCWzEzybhwbW0jBrIoeYe15sjhzQDbbZOc0QjGA6f_nRDW2iSwkeHxIP5kko77TnjmrlaUFixpuIOkoxpjwND9STzKxES2CNc4OZvzOz0dkcsGix3Ifh3wbz4NLNBW8AarHLb_ovFx4QZZlkEKjzWT9lfjZeEL4tX9Xozmf722qoQmuJakOyAp-6dz4UJj_hcArnEU4-MWlu2sLIDqRaS1xBAH4ydxtd0OIJCsmUwJIYcy1JcOp4p3XGjSmzh732MSALvX9YhiMp8A6638yZWAnSBnJOYVnrz8IE7iTqsKXgsQ",
        "p": "3mOGjvXTix0pDsO9kxDJ7CPkCLY4YzUaQV1zknShPIImDAQw-IiRejG_oZXNzGeC1N3qfGjmRbd20IrGF7Ur9CPkjfMxcmbvcQxhQRxWzO2WuP2iemmBB12EyFGmtyztQuSOREmboMt-hB1kFGjSlOJPchGZBj74ZcaTUkJmsGU",
        "q": "zr4J1wH9Vz6BtOTuIwsC5J_V1UWKd1ILYJlQQNB6b0g_fVbM7qeHLCUeRXDef3jV4xcp_iIOzwntKJlBXiEG6ZKJgV9GQSIGfnI75XCEyklqhEXuejoE-Eh75qtUONZcXVq7u5mr0W44nmohZdD9xsebOwC_PnmeA-v33S5Qw6k",
        "dp": "istGwZZ-7oXGiCZ1_IEv5KcJvL4tNw1_U2hFpxQPRTpdEIbVIWfqk37VAL4D8RxxNPVDUV4OyVgVWVYjB8zUn8x-6nDrXWEM81ssn3xWWBO4S8BQVWHfW39sTbFYAV6SvXrzp37hGFuonD_TpEE_nBgaSTDedl16ndpvO5mhiVk",
        "dq": "pfgh5h2Ox-9CKXpvQmqgk_FMtL3y_v86av4pUx8KazPQ5Eo-koijF2lk99I4jJTxADGkYIPu537MiP8fXvWcmv4srVNTDw7Fr9T9CKBfuhVeEXoijLTvMHLgJLn-DvLni3o_o8cmDCc0BNimnxo74Mx1bdSXswvnMrbIcSOxaqE",
        "qi": "YdkB_HxnEyRl0HjBLZgVLN8gmWAcmTGfHUbt0YFe0_g320csJeX3UX_kFShqR5W_K_987yA1JAHX0x4gj6lozpGEEddJ_b6pR918PQ36_SyT2EcTS_g4z_Z4yJh3oLVSOy5CHy0Vdr0nTF3Y_H5V4rFuOHIeOg40f_4QDr8z6Vc",
    ]

    static func apple(sub: String, audience: String) throws -> String {
        let iat = Int(Date().timeIntervalSince1970)
        let header = ["alg": "RS256", "kid": kid, "typ": "JWT"]
        let claims: [String: Any] = [
            "iss": "https://appleid.apple.com", "aud": audience, "sub": sub, "iat": iat, "exp": iat + 600,
        ]
        let signingInput = try encode(header) + "." + encode(claims)
        var error: Unmanaged<CFError>?
        guard let signature = SecKeyCreateSignature(
            try privateKey(), .rsaSignatureMessagePKCS1v15SHA256, Data(signingInput.utf8) as CFData, &error
        ) as Data? else {
            throw error!.takeRetainedValue() as Error
        }
        return signingInput + "." + base64url(signature)
    }

    private static func encode(_ object: Any) throws -> String {
        base64url(try JSONSerialization.data(withJSONObject: object, options: [.sortedKeys]))
    }

    /// PKCS#1 `RSAPrivateKey` DER from the JWK, which is what SecKey takes.
    private static func privateKey() throws -> SecKey {
        var body = derInteger(Data([0]))
        for field in ["n", "e", "d", "p", "q", "dp", "dq", "qi"] {
            body += derInteger(try XCTUnwrap(base64urlDecode(jwk[field]!), "bad \(field)"))
        }
        let der = Data([0x30]) + derLength(body.count) + body
        let attributes: [CFString: Any] = [
            kSecAttrKeyType: kSecAttrKeyTypeRSA, kSecAttrKeyClass: kSecAttrKeyClassPrivate,
        ]
        var error: Unmanaged<CFError>?
        guard let key = SecKeyCreateWithData(der as CFData, attributes as CFDictionary, &error) else {
            throw error!.takeRetainedValue() as Error
        }
        return key
    }

    private static func derInteger(_ bytes: Data) -> Data {
        var value = Data(bytes.drop { $0 == 0 })
        if value.isEmpty { value = Data([0]) }
        // A set high bit would read as negative.
        if value.first! & 0x80 != 0 { value.insert(0, at: 0) }
        return Data([0x02]) + derLength(value.count) + value
    }

    private static func derLength(_ length: Int) -> Data {
        if length < 0x80 { return Data([UInt8(length)]) }
        var bytes: [UInt8] = []
        var rest = length
        while rest > 0 {
            bytes.insert(UInt8(rest & 0xff), at: 0)
            rest >>= 8
        }
        return Data([0x80 | UInt8(bytes.count)] + bytes)
    }

    private static func base64url(_ data: Data) -> String {
        data.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    private static func base64urlDecode(_ string: String) -> Data? {
        var s = string.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        while s.count % 4 != 0 { s += "=" }
        return Data(base64Encoded: s)
    }
}
