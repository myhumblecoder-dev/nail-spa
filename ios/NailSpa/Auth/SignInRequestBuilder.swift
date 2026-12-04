import Foundation

/// The body of `POST /api/v1/auth/apple` (architecture §2.2;
/// src/lib/nativeSignIn.ts). `fullName` is left out of the JSON when nil:
/// the server accepts it absent or null, and keeps the first name it got.
struct AppleSignInBody: Encodable, Equatable {
    let identityToken: String
    let fullName: String?
}

/// Turns what Apple's sheet hands back into the sign-in request. Pure, so the
/// one part of Sign in with Apple that a test runner can reach is tested.
enum SignInRequestBuilder {
    static let applePath = "/api/v1/auth/apple"

    /// The server's own limit on `fullName` (`z.string().max(200)`).
    static let fullNameLimit = 200

    enum Problem: Error, Equatable {
        /// Apple returned a credential without a usable token. Nothing is
        /// sent: the server could only answer `400 invalid_request`.
        case missingIdentityToken
    }

    static func apple(identityToken: Data?, fullName: PersonNameComponents?) throws -> AppleSignInBody {
        guard let identityToken, let token = String(data: identityToken, encoding: .utf8), !token.isEmpty else {
            throw Problem.missingIdentityToken
        }
        return AppleSignInBody(identityToken: token, fullName: name(from: fullName))
    }

    /// Apple gives the name only on the first authorization; later ones
    /// return nil or components with every part empty, and those send no
    /// name at all (architecture §2.3). Given then family name, joined by
    /// hand rather than with `PersonNameComponentsFormatter`, whose order
    /// follows the phone's locale: the studio reads the name as typed.
    ///
    /// A name over the server's limit is dropped, not cut: the server would
    /// refuse the whole sign-in for it, and the person is asked for a name
    /// again later anyway. Sanitising is the server's (src/lib/personName.ts).
    static func name(from components: PersonNameComponents?) -> String? {
        guard let components else { return nil }
        let parts = [components.givenName, components.familyName]
            .compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
        let joined = parts.joined(separator: " ")
        // UTF-16 units, because that is what a JavaScript string's length
        // (and so zod's max) counts; Swift's `count` counts fewer for emoji.
        guard !joined.isEmpty, joined.utf16.count <= fullNameLimit else { return nil }
        return joined
    }
}
