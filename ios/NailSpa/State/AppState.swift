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

    /// What "Show address" fetched (ADR 0110). Memory only, and here rather
    /// than on the Visit screen so the session's end and the background can
    /// forget it wherever it is shown. Unwrapped for the same reason as `api`.
    @ObservationIgnored private(set) var addresses: AddressReveal!

    /// Yoyo's settings row (S9.8): the phrase and the studio address, so it
    /// goes on background and at the session's end with the shown address
    /// (ADR 0110). Unwrapped for the same reason as `api`.
    @ObservationIgnored private(set) var ownerSettings: OwnerSettingsStore!

    /// The `authorizationCode` from this launch's Sign in with Apple, for
    /// account deletion to send so the server can revoke Apple's tokens
    /// (ADR 0041). Memory only, never the Keychain: it is a credential, it is
    /// single-use and lives about five minutes, so a stored one would be
    /// stale by the time anyone deleted. Nil after a relaunch, a sign-out or
    /// any other sign-in; deletion then has to ask Apple for a fresh one.
    @ObservationIgnored private(set) var appleAuthorizationCode: String?
    @ObservationIgnored private let tokenStore: TokenStoring
    @ObservationIgnored private static let log = Logger(subsystem: "dev.myhumblecoder.nailspa", category: "app")

    /// This phone's notifications for whoever is signed in (ADR 0110 Q8, ADR
    /// 0112). Told every stage this state learns, so it asks for permission
    /// and registers at the right moments. Unwrapped for the same reason as
    /// `api`; observed, for the "Notifications are off" banner.
    private(set) var push: PushRegistration!

    /// `push` is required, not defaulted: the real one shows a system prompt,
    /// which a unit test would wait on forever.
    init(
        baseURL: URL, tokenStore: TokenStoring, session: URLSession = APIClient.defaultSession,
        push system: PushSystem, deviceTokens: DeviceTokenStoring, apnsEnvironment: APNsEnvironment = .current
    ) {
        self.tokenStore = tokenStore
        api = APIClient(baseURL: baseURL, session: session, tokenStore: tokenStore) { [weak self] in
            // The client has already cleared the token.
            self?.sessionEnded()
        }
        let client: APIClient = api
        addresses = AddressReveal { id in try await client.address(for: id) }
        ownerSettings = OwnerSettingsStore { client }
        push = PushRegistration(
            system: system, environment: apnsEnvironment, tokens: deviceTokens,
            register: { token, environment in try await client.registerDevice(token: token, environment: environment) },
            unregister: { token in try await client.unregisterDevice(token: token) }
        )
    }

    /// The session is gone (sign-out, or a 401 for it): forget everything
    /// that was this person's, the Apple code, the held invite code and any
    /// address shown included, so whoever signs in next on this phone is not
    /// handed them (ADR 0041, 0109, 0110).
    private func sessionEnded() {
        appleAuthorizationCode = nil
        addresses.clear()
        ownerSettings.clear()
        push.sessionEnded()
        nameRequest = nil
        invite = InviteFlow()
        phase = .signedOut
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
    /// A held invite code is redeemed as soon as the stage allows it.
    func refresh() async {
        await loadMe()
        await redeemHeldInvite()
    }

    private func loadMe() async {
        do {
            let me = try await api.me()
            phase = .signedIn(me)
            // Not awaited: a permission prompt waits on the person, and the
            // stage's own screen must not.
            push.update(stage: me.stage)
        } catch APIError.unauthorized {
            // APIClient clears the token only if the 401 was for the session
            // still stored. A token left behind is a newer sign-in that landed
            // while this request was in flight, so this 401 says nothing about
            // it: load `/me` with that one instead of signing the user out.
            // (Each 401 for the stored token clears it, so this cannot loop.)
            if tokenStore.read() != nil {
                await loadMe()
            } else {
                sessionEnded()
            }
        } catch APIError.notSignedIn {
            // No session was sent, so none ended: a link opened while signed
            // out stays held for the sign-in that follows.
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
        signedOutNotice = nil
        nameRequest = nil
        // Whoever was signed in before may not be who signs in now: their
        // address goes, and this phone's token is registered afresh.
        addresses.clear()
        ownerSettings.clear()
        push.sessionStarted()
        tokenStore.write(token)
        signedInFromLanding()
        await refresh()
    }

    /// Adopts a native sign-in's answer. The stage comes from the answer
    /// itself, not a `/me` reload (ADR 0078): a blocked identity's token
    /// authenticates nothing, so `/me` would say "signed out" where the
    /// answer says "removed".
    ///
    /// Signing in from an invite's landing is its "Continue" (ux-design
    /// §4.1), and someone already past terms redeems a held code at once.
    /// A removed answer sends nothing (`redeemHeldInvite`), so the unbacked
    /// token is never used.
    func adoptSignIn(_ reply: SignInReply, appleAuthorizationCode code: String?) async {
        tokenStore.write(reply.token)
        appleAuthorizationCode = code
        signedOutNotice = nil
        nameRequest = nil
        addresses.clear()
        ownerSettings.clear()
        push.sessionStarted()
        signedInFromLanding()
        phase = .signedIn(reply.me)
        push.update(stage: reply.me.stage)
        await redeemHeldInvite()
    }

    /// Forgets the session on the phone even when the server cannot be told,
    /// so signing out always works offline.
    func signOut() async {
        do {
            // Read once: a token registered while the call is out must not
            // be taken for the one the server just removed.
            let sent = push.deviceToken
            try await api.signOut(deviceToken: sent)
            push.signOutConfirmed(sent: sent)
        } catch {
            Self.log.notice("Sign-out not confirmed by the server: \(String(describing: error), privacy: .public)")
        }
        tokenStore.clear()
        sessionEnded()
    }

    // MARK: - The account (S12.3, ADR 0040, 0105)

    /// A line the sign-in screen shows after the session ended on purpose:
    /// "Your account has been deleted." (ux-design §4.8). Memory only, and
    /// gone with the next sign-in.
    private(set) var signedOutNotice: String?

    /// Deletes the account. Everything this phone holds of the person goes
    /// only once the server confirms (architecture §10.5): a failure throws
    /// and leaves the session, so the app never says an account is gone that
    /// still exists. The device rows went with the account on the server, so
    /// the phone's saved push token goes too, as on a confirmed sign-out.
    func deleteAccount(appleAuthorizationCode code: String?) async throws {
        try await api.deleteAccount(appleAuthorizationCode: code)
        push.accountDeleted()
        tokenStore.clear()
        sessionEnded()
        signedOutNotice = DeleteCopy.deleted
    }

    /// `PATCH /api/v1/me {name}`: the server's `meDto` replaces `me`, so the
    /// name shown is the one it kept.
    func updateName(_ name: String) async throws {
        let me = try await api.updateName(name)
        // Signed out meanwhile (a 401 elsewhere): nothing to show it on.
        guard self.me != nil else { return }
        phase = .signedIn(me)
    }

    /// The app left the screen: the address goes (ADR 0110, ux-design
    /// §4.11). Coming back shows Show address again, which asks the server
    /// afresh. The session stays.
    func wentToBackground() {
        addresses.clear()
        ownerSettings.clear()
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

    // MARK: - Invite links (S6.3, ux-design §4.1, ADR 0109)

    /// The code from an invite link, held in memory through sign-in and
    /// terms (architecture §2.5) and redeemed after them.
    private(set) var invite = InviteFlow()

    var pendingInviteCode: String? { invite.code }

    /// What stands in front of the stage's screen for the held code, if anything.
    var inviteLanding: InviteFlow.Landing? {
        switch phase {
        case .signedOut, .signedIn: invite.landing(on: screen)
        case .launching, .unreachable: nil
        }
    }

    /// The Router handed over a link's code. Past onboarding it is redeemed
    /// at once; before, the preview says what the landing shows.
    func holdInvite(_ code: String) async {
        invite.hold(code)
        // Past onboarding (or removed) the preview would add nothing.
        if let me, InviteFlow.step(for: me.stage) != .wait {
            await redeemHeldInvite()
            return
        }
        do {
            let preview = try await api.previewInvite(code: code)
            invite.previewed(preview, for: code)
        } catch {
            Self.log.notice("Invite preview failed: \(String(describing: error), privacy: .public)")
            invite.previewUnavailable(for: code)
        }
        // The stage may have moved on while the preview was in flight.
        await redeemHeldInvite()
    }

    /// Signing in from the signed-out invite landing is its "Continue"
    /// (ux-design §4.1): the next step shows, not the landing again. Only
    /// from signed out: a sign-in while already signed in (a second account,
    /// a Debug relaunch) must not dismiss a message the person hasn't read.
    private func signedInFromLanding() {
        if phase == .signedOut { invite.continuePastLanding() }
    }

    /// "Continue" on the landing.
    func continuePastInvite() {
        invite.continuePastLanding()
    }

    func dismissInviteWelcome() {
        invite.dismissWelcome()
    }

    /// Redeems the held code if the stage is past onboarding, then reloads
    /// `/me`: the stage that follows is the server's (ADR 0032). Called after
    /// every `/me` load, so whichever step finishes onboarding triggers it.
    func redeemHeldInvite() async {
        guard let me else { return }
        if InviteFlow.step(for: me.stage) == .refuse {
            // The server answers a removed member 403 before it reads the
            // code: say what a declined requester's refused redeem says,
            // without sending anything (review of #140).
            if invite.code != nil { invite.refused() }
            return
        }
        guard invite.shouldRedeem(at: me.stage), let code = invite.startRedeem() else { return }
        let wasMember = me.stage == .active
        do {
            try await api.redeemInvite(code: code)
            invite.admitted(wasMember: wasMember)
            await refresh()
        } catch APIError.server(_, "invite_not_valid", _) {
            invite.refused()
        } catch APIError.unauthorized {
            // The session is gone and `sessionEnded` already forgot the code.
            return
        } catch APIError.server(409, "needs_name", _) {
            // No name on the account (a row that accepted the terms before
            // they needed one): not "isn't working", and a retry would only
            // fail again. To the name field on the terms screen; the code
            // waits, and finishedTerms' /me reload redeems it (ADR 0110).
            invite.interrupted()
            await loadMe()
            askForName(prefill: nil)
        } catch APIError.server(409, _, _) {
            // needs_terms: not yet, never "isn't working". /me was out of date. Reload it (not
            // `refresh`, which would redeem again); the code waits for those
            // steps. If /me still says otherwise, offer a retry, not a loop.
            invite.interrupted()
            await loadMe()
            if let stage = self.me?.stage, InviteFlow.step(for: stage) == .redeem { invite.failed() }
        } catch {
            Self.log.error("Invite redeem failed: \(String(describing: error), privacy: .public)")
            invite.failed()
        }
    }
}
