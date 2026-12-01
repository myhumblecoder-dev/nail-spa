import SwiftUI

/// The filled rose button (ux-design §2).
struct PrimaryButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.headline)
            .foregroundStyle(Theme.onAccent)
            .frame(maxWidth: .infinity, minHeight: Theme.buttonHeight)
            .background(Theme.accent, in: RoundedRectangle(cornerRadius: Theme.controlRadius))
            .opacity(configuration.isPressed ? 0.85 : 1)
            .modifier(DimmedWhenDisabled())
    }
}

/// The outlined secondary button.
struct SecondaryButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.headline)
            .foregroundStyle(Theme.ink)
            .frame(maxWidth: .infinity, minHeight: Theme.buttonHeight)
            .background(Theme.card, in: RoundedRectangle(cornerRadius: Theme.controlRadius))
            .overlay(RoundedRectangle(cornerRadius: Theme.controlRadius).stroke(Theme.border, lineWidth: 1))
            .opacity(configuration.isPressed ? 0.85 : 1)
            .modifier(DimmedWhenDisabled())
    }
}

/// A custom ButtonStyle draws every state itself, disabled included; a
/// disabled button that looks tappable reads as broken.
private struct DimmedWhenDisabled: ViewModifier {
    @Environment(\.isEnabled) private var isEnabled

    func body(content: Content) -> some View {
        content.opacity(isEnabled ? 1 : 0.45)
    }
}

/// A full-screen message with actions underneath: request sent, the neutral
/// closed screen, the onboarding steps still to come.
struct MessageScreen<Actions: View>: View {
    var symbol: String?
    let title: String
    let message: String
    @ViewBuilder var actions: Actions

    var body: some View {
        ZStack {
            Theme.bg.ignoresSafeArea()
            VStack(spacing: 16) {
                Spacer()
                if let symbol {
                    Image(systemName: symbol)
                        .font(.system(size: 44, weight: .semibold))
                        .foregroundStyle(Theme.accent)
                        .accessibilityHidden(true)
                }
                Text(title)
                    .font(.title2.weight(.semibold))
                    .foregroundStyle(Theme.ink)
                    .multilineTextAlignment(.center)
                Text(message)
                    .font(.body)
                    .foregroundStyle(Theme.secondary)
                    .multilineTextAlignment(.center)
                Spacer()
                actions
            }
            .padding(Theme.gutter)
        }
    }
}

/// Sign out, wherever a screen offers it.
struct SignOutButton: View {
    @Environment(AppState.self) private var appState

    var body: some View {
        Button("Sign out") { Task { await appState.signOut() } }
            .buttonStyle(SecondaryButtonStyle())
            .accessibilityIdentifier("signOut")
    }
}

/// A tab root that a later story fills in. The tab supplies the
/// `NavigationStack`, whose path the Router drives.
struct TabPlaceholder: View {
    let title: String
    let detail: String

    var body: some View {
        ZStack {
            Theme.bg.ignoresSafeArea()
            Text(detail)
                .font(.body)
                .foregroundStyle(Theme.secondary)
                .multilineTextAlignment(.center)
                .padding(Theme.gutter)
        }
        .navigationTitle(title)
    }
}
