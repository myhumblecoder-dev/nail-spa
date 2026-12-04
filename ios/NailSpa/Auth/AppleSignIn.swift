import AuthenticationServices
import Foundation
import Observation
import OSLog

/// What the Apple sheet hands back, in a form a test can build:
/// `ASAuthorizationAppleIDCredential` has no public initializer.
struct AppleCredential: Equatable {
    let identityToken: Data?
    let authorizationCode: Data?
    let fullName: PersonNameComponents?

    init(identityToken: Data?, authorizationCode: Data?, fullName: PersonNameComponents?) {
        self.identityToken = identityToken
        self.authorizationCode = authorizationCode
        self.fullName = fullName
    }

    init(_ credential: ASAuthorizationAppleIDCredential) {
        self.init(
            identityToken: credential.identityToken,
            authorizationCode: credential.authorizationCode,
            fullName: credential.fullName
        )
    }

    /// Apple's sheet answers through `ASAuthorization`; anything that is not
    /// an Apple ID credential (a password, say, which we never ask for) is a
    /// failure, not a crash.
    static func from(_ authorization: ASAuthorization) -> Result<AppleCredential, Error> {
        guard let credential = authorization.credential as? ASAuthorizationAppleIDCredential else {
            return .failure(ASAuthorizationError(.invalidResponse))
        }
        return .success(AppleCredential(credential))
    }
}

/// `{token, expires, me}` from `POST /api/v1/auth/apple`. `expires` is not
/// read: the server enforces it, and a dead session comes back as a 401.
struct SignInReply: Decodable, Equatable {
    let token: String
    let me: Me
}

extension APIClient {
    /// Unauthenticated: the sign-in carries no session, so a stale one is not
    /// sent along, and a 401 for a bad Apple token cannot sign anyone out.
    func signInWithApple(_ body: AppleSignInBody) async throws -> SignInReply {
        try await send(SignInRequestBuilder.applePath, method: "POST", body: body, authenticated: false)
    }
}

/// The sign-in button's state (S4.5). The sheet opens with `begin()` and its
/// answer goes to `finish(_:)`; on success `AppState` takes over and the
/// screen for the stage the server returned replaces this one.
@MainActor
@Observable
final class AppleSignInModel {
    enum Status: Equatable {
        case idle
        /// The sheet is up, or the token is on its way to the server.
        case signingIn
        /// A calm line under the button. Cancel never gets here.
        case failed(String)
    }

    private(set) var status: Status = .idle

    @ObservationIgnored private let appState: AppState
    @ObservationIgnored private static let log = Logger(subsystem: "dev.myhumblecoder.nailspa", category: "auth")

    init(appState: AppState) {
        self.appState = appState
    }

    var isWorking: Bool { status == .signingIn }

    func begin() {
        status = .signingIn
    }

    func finish(_ result: Result<AppleCredential, Error>) async {
        switch result {
        case .failure(let error):
            // Closing the sheet is a choice, not a problem: no banner
            // (issue #17, "Cancelled sign-in").
            if let apple = error as? ASAuthorizationError, apple.code == .canceled {
                status = .idle
                return
            }
            // The reason goes to the log only; the person can do nothing
            // with Apple's error codes.
            Self.log.error("Sign in with Apple failed: \(String(describing: error), privacy: .public)")
            status = .failed(ErrorCopy.signInFailed)

        case .success(let credential):
            do {
                let body = try SignInRequestBuilder.apple(
                    identityToken: credential.identityToken, fullName: credential.fullName
                )
                status = .signingIn
                let reply = try await appState.api.signInWithApple(body)
                let code = credential.authorizationCode.flatMap { String(data: $0, encoding: .utf8) }
                appState.adoptSignIn(reply, appleAuthorizationCode: code)
                status = .idle
            } catch {
                Self.log.error("POST \(SignInRequestBuilder.applePath, privacy: .public) failed: \(String(describing: error), privacy: .public)")
                status = .failed(ErrorCopy.signIn(error))
            }
        }
    }
}

extension ErrorCopy {
    /// One line for every way sign-in can fail but a limit: a bad or expired
    /// Apple token, the server not set up, the connection. Nothing in it says
    /// which, so it reveals nothing about the account (ADR 0037) and asks
    /// only what the person can do.
    static let signInFailed = "Sign-in didn't go through. Please try again."

    static func signIn(_ error: Error) -> String {
        if case .server(429, _, _)? = error as? APIError { return tooMany }
        return signInFailed
    }
}
