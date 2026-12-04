import SwiftUI

/// What an invite link shows in front of the stage's screen (ux-design §4.1,
/// ADR 0109): who invited you, then sign-in or Continue; the one generic line
/// for any link that can't be used; and a wait while the code is redeemed.
/// `InviteFlow` decides which; this only lays it out.
struct InviteLandingView: View {
    let landing: InviteFlow.Landing
    let signedOut: Bool
    /// The stage's screen behind is the neutral closed one (declined or removed).
    var closedBehind = false
    @Environment(AppState.self) private var appState

    var body: some View {
        ZStack {
            Theme.bg.ignoresSafeArea()
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    content
                }
                .padding(Theme.gutter)
            }
        }
        .animation(.default, value: landing)
    }

    @ViewBuilder
    private var content: some View {
        switch landing {
        case .checking:
            header(title: "You're invited", detail: "Checking your invite…")
            ProgressView().frame(maxWidth: .infinity, minHeight: 120)
        case .invited(let name):
            header(title: InviteFlow.title(inviterFirstName: name), detail: "A quiet, one-chair nail studio. Invite only.")
            next
        case .notValid:
            header(title: "Invite link", detail: nil)
            OnboardingBanner(text: ErrorCopy.inviteNotValid, identifier: "invite.notValid")
            // Not for declined or removed people: they can't ask, and the two
            // must look the same (ux-design §3.1).
            if !closedBehind {
                Text("Have the secret phrase? You can ask to join instead.")
                    .font(.footnote)
                    .foregroundStyle(Theme.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            next
        case .redeeming:
            header(title: "You're invited", detail: "Accepting your invite…")
            ProgressView().frame(maxWidth: .infinity, minHeight: 120)
                .accessibilityIdentifier("invite.redeeming")
        case .retry:
            header(title: "You're invited", detail: nil)
            OnboardingBanner(text: ErrorCopy.generic, identifier: "invite.problem")
            Button("Try again") { Task { await appState.redeemHeldInvite() } }
                .buttonStyle(PrimaryButtonStyle())
                .accessibilityIdentifier("invite.retry")
            SignOutButton().padding(.top, 8)
        }
    }

    /// Signed out, the landing is the sign-in screen with the invitation on
    /// top (ux-design §4.1); signed in, Continue shows the step that's next.
    @ViewBuilder
    private var next: some View {
        if signedOut {
            SignInButtons(appState: appState)
                .padding(.top, 8)
        } else {
            Button("Continue") { appState.continuePastInvite() }
                .buttonStyle(PrimaryButtonStyle())
                .accessibilityIdentifier("invite.continue")
        }
    }

    private func header(title: String, detail: String?) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Image(systemName: "sparkles")
                .font(.system(size: 36, weight: .semibold))
                .foregroundStyle(Theme.accent)
                .accessibilityHidden(true)
                .padding(.bottom, 8)
            Text(title)
                .font(.largeTitle.bold())
                .foregroundStyle(Theme.ink)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
            if let detail {
                Text(detail)
                    .font(.body)
                    .foregroundStyle(Theme.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(.top, 32)
    }
}
