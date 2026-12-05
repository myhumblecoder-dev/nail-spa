import SwiftUI

/// Shows the screen for the signed-in user's stage, then role (architecture
/// §10.3). The mapping itself is `StageScreen`, which is unit-tested.
struct RootView: View {
    @Environment(AppState.self) private var appState
    @Environment(Router.self) private var router

    var body: some View {
        Group {
            switch appState.phase {
            case .launching:
                ZStack {
                    Theme.bg.ignoresSafeArea()
                    ProgressView()
                }
            case .unreachable:
                UnreachableView()
            case .signedOut, .signedIn:
                // An invite link's landing stands in front of the stage's
                // screen until it is continued or redeemed (ADR 0109).
                if let landing = appState.inviteLanding {
                    InviteLandingView(
                        landing: landing,
                        signedOut: appState.phase == .signedOut,
                        closedBehind: appState.screen == .closed
                    )
                } else {
                    screen(appState.screen)
                }
            }
        }
        .tint(Theme.accent)
        // The Router parses links; AppState holds an invite's code through
        // onboarding and redeems it. `initial`, so a link that cold-launched
        // the app before this view existed is not lost.
        .onChange(of: router.receivedInviteCode, initial: true) {
            guard let code = router.takeInviteCode() else { return }
            Task { await appState.holdInvite(code) }
        }
        // Held routes (a tap or link while signed out or onboarding) apply
        // once the screen reaches stage active (architecture §10.4).
        .onChange(of: appState.screen, initial: true) { _, screen in
            router.update(screen: screen)
        }
    }

    @ViewBuilder
    private func screen(_ screen: Screen) -> some View {
        switch screen {
        case .signIn: SignInView(appState: appState)
        // After each step `/me` is reloaded and the stage picks the next
        // screen (ADR 0032); neither view decides where to go.
        // There is no phone step (ADR 0110): sign-in leads straight here.
        case .terms:
            TermsView(
                api: appState.api, baseURL: AppConfig.apiBaseURL,
                asksName: appState.termsAsksName, name: appState.termsNamePrefill
            ) { [appState] in
                await appState.finishedTerms()
            }
        case .join: JoinRequestView(name: appState.me?.name)
        case .requestSent: RequestSentView(name: appState.me?.name)
        case .closed: ClosedView()
        case .owner(let tabs): OwnerTabs(tabs: tabs, api: appState.api)
        case .client(let tabs): ClientTabs(tabs: tabs)
        }
    }
}

/// There is a session but `/me` failed: offer a retry rather than signing out.
private struct UnreachableView: View {
    @Environment(AppState.self) private var appState

    var body: some View {
        MessageScreen(
            title: "Couldn't reach Yoyo's",
            message: "Check your connection and try again."
        ) {
            Button("Try again") { Task { await appState.refresh() } }
                .buttonStyle(PrimaryButtonStyle())
        }
    }
}
