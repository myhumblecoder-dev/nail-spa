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

    var screen: Screen { StageScreen.screen(for: me, askingName: nameRequest != nil) }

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
            self?.nameRequest = nil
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
        nameRequest = nil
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
        nameRequest = nil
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
        nameRequest = nil
        phase = .signedOut
    }

    // MARK: - The name (ADR 0110, ux-design §4.2a)

    /// The server answered `409 needs_name` past the terms: the name field
    /// is to be shown, prefilled with `prefill`. Memory only, and only for
    /// this session.
    struct NameRequest: Equatable {
        var prefill: String
    }

    private(set) var nameRequest: NameRequest?

    /// Sends the person back to the name field on the terms screen
    /// (`StageScreen`), prefilled with any name the server holds, else what
    /// they typed where the refusal came from.
    func askForName(prefill: String?) {
        nameRequest = NameRequest(prefill: me?.name ?? prefill ?? "")
    }

    /// Whether the terms screen shows its required name field: the server
    /// holds no name, or it said it needs one.
    var termsAsksName: Bool { me?.name == nil || nameRequest != nil }

    /// What the field starts with: any name the server holds.
    var termsNamePrefill: String { me?.name ?? nameRequest?.prefill ?? "" }

    /// The terms screen is done (name saved, terms accepted): the stage's
    /// own screen comes back, from a fresh `/me`.
    func finishedTerms() async {
        nameRequest = nil
        await refresh()
    }
}
