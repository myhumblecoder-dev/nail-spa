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
                screen(appState.screen)
            }
        }
        .tint(Theme.accent)
        // Held routes (a tap or link while signed out or onboarding) apply
        // once the screen reaches stage active (architecture §10.4).
        .onChange(of: appState.screen, initial: true) { _, screen in
            router.update(screen: screen)
        }
    }

    @ViewBuilder
    private func screen(_ screen: Screen) -> some View {
        switch screen {
        case .signIn: SignInView()
        case .verifyPhone:
            StepPlaceholderView(title: "Verify your phone", detail: "Your mobile number gets a 6-digit code.")
        case .terms:
            StepPlaceholderView(title: "Studio terms", detail: "Read and agree to Yoyo's studio terms.")
        case .join:
            StepPlaceholderView(title: "Request to join", detail: "Yoyo's is invite-only. If a friend gave you the secret phrase, ask here.")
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
