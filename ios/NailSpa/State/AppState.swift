import Foundation
import Observation
import OSLog

/// Who is signed in, as the server last said. `RootView` renders `screen`.
@MainActor
@Observable
final class AppState {
    enum Phase: Equatable {
        /// Before the first `start()`: nothing is known yet.
        case launching
        case signedOut
        case signedIn(Me)
        /// There is a session but `/me` could not be loaded (offline, a
        /// server error). Not a sign-out: the session may be fine.
        case unreachable
    }

    private(set) var phase: Phase = .launching

    var me: Me? {
        if case .signedIn(let me) = phase { return me }
        return nil
    }

    var screen: Screen { StageScreen.screen(for: me) }

    /// Implicitly unwrapped only because its 401 hook needs `self`, which
    /// does not exist until every stored property is set.
    @ObservationIgnored private(set) var api: APIClient!

    /// The `authorizationCode` from this launch's Sign in with Apple, for
    /// account deletion to send so the server can revoke Apple's tokens
    /// (ADR 0041). Memory only, never the Keychain: it is a credential, it is
    /// single-use and lives about five minutes, so a stored one would be
    /// stale by the time anyone deleted. Nil after a relaunch, a sign-out or
    /// any other sign-in; deletion then has to ask Apple for a fresh one.
    @ObservationIgnored private(set) var appleAuthorizationCode: String?
    @ObservationIgnored private let tokenStore: TokenStoring
    @ObservationIgnored private static let log = Logger(subsystem: "dev.myhumblecoder.nailspa", category: "app")

    init(baseURL: URL, tokenStore: TokenStoring, session: URLSession = APIClient.defaultSession) {
        self.tokenStore = tokenStore
        api = APIClient(baseURL: baseURL, session: session, tokenStore: tokenStore) { [weak self] in
            // The client has already cleared the token.
            self?.appleAuthorizationCode = nil
            self?.phase = .signedOut
        }
    }

    /// At launch: no session means sign-in, without a round trip.
    func start() async {
        guard tokenStore.read() != nil else {
            phase = .signedOut
            return
        }
        await refresh()
    }

    /// Reloads `/me`. Call it whenever the stage may have moved on the server.
    func refresh() async {
        do {
            phase = .signedIn(try await api.me())
        } catch APIError.unauthorized {
            // APIClient clears the token only if the 401 was for the session
            // still stored. A token left behind is a newer sign-in that landed
            // while this request was in flight, so this 401 says nothing about
            // it: load `/me` with that one instead of signing the user out.
            // (Each 401 for the stored token clears it, so this cannot loop.)
            if tokenStore.read() != nil {
                await refresh()
            } else {
                phase = .signedOut
            }
        } catch APIError.notSignedIn {
            phase = .signedOut
        } catch {
            Self.log.error("GET /api/v1/me failed: \(String(describing: error), privacy: .public)")
            phase = .unreachable
        }
    }

    /// Adopts a session token whose owner `/me` must still say (the Debug
    /// persona picker) and loads who it belongs to.
    func signIn(token: String) async {
        appleAuthorizationCode = nil
        tokenStore.write(token)
        await refresh()
    }

    /// Adopts a native sign-in's answer. The stage comes from the answer
    /// itself, not a `/me` reload (ADR 0078): a blocked identity's token
    /// authenticates nothing, so `/me` would say "signed out" where the
    /// answer says "removed".
    func adoptSignIn(_ reply: SignInReply, appleAuthorizationCode code: String?) {
        tokenStore.write(reply.token)
        appleAuthorizationCode = code
        phase = .signedIn(reply.me)
    }

    /// Forgets the session on the phone even when the server cannot be told,
    /// so signing out always works offline.
    func signOut() async {
        do {
            try await api.signOut()
        } catch {
            Self.log.notice("Sign-out not confirmed by the server: \(String(describing: error), privacy: .public)")
        }
        tokenStore.clear()
        appleAuthorizationCode = nil
        phase = .signedOut
    }

    /// After an approved code. A token means the number linked this sign-in
    /// to the member who holds it (ADR 0031): the server deleted the session
    /// this app held, so the new one replaces it in the Keychain before `/me`
    /// is reloaded with it. Either way the next screen is the stage's.
    func phoneVerified(_ reply: PhoneCheckReply) async {
        if let token = reply.token, !token.isEmpty {
            tokenStore.write(token)
        }
        await refresh()
    }
}
