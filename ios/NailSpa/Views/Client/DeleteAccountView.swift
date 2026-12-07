import SwiftUI

/// "Delete your account?" (ux-design §4.8): what deleting does, then a
/// two-button confirm. "Delete account" opens Apple's sheet for a fresh code
/// (ADR 0041) and sends the deletion; on the server's yes the app is signed
/// out and the sign-in screen says "Your account has been deleted." Shown as
/// a sheet, so it works the same from Account and from the stage screens
/// that have no tabs (removed, declined, waiting).
struct DeleteAccountView: View {
    @Environment(\.dismiss) private var dismiss
    @State private var model: DeleteAccountModel

    @MainActor
    init(appState: AppState) {
        _model = State(initialValue: DeleteAccountModel(appState: appState, reauthorizer: AppleReauthorization.current()))
    }

    var body: some View {
        ZStack {
            Theme.bg.ignoresSafeArea()
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    VStack(alignment: .leading, spacing: 8) {
                        Text(DeleteCopy.title)
                            .font(.largeTitle.bold())
                            .foregroundStyle(Theme.ink)
                            .accessibilityAddTraits(.isHeader)
                        Text(model.message)
                            .font(.body)
                            .foregroundStyle(Theme.secondary)
                            .fixedSize(horizontal: false, vertical: true)
                            .accessibilityIdentifier("delete.message")
                    }
                    .padding(.top, 32)

                    if case .failed(let problem) = model.status {
                        OnboardingBanner(text: problem, identifier: "delete.problem")
                    }

                    Button {
                        Task { await model.delete() }
                    } label: {
                        if model.isDeleting {
                            ProgressView().tint(.white)
                        } else {
                            Text(DeleteCopy.confirm)
                        }
                    }
                    .buttonStyle(DangerButtonStyle())
                    .disabled(model.isDeleting)
                    .accessibilityIdentifier("delete.confirm")

                    Button(DeleteCopy.keep) { dismiss() }
                        .buttonStyle(SecondaryButtonStyle())
                        .disabled(model.isDeleting)
                        .accessibilityIdentifier("delete.keep")
                }
                .padding(Theme.gutter)
            }
        }
        .interactiveDismissDisabled(model.isDeleting)
        .task { await model.load() }
    }
}

/// The one red button: an action that can't be undone (ux-design §2).
struct DangerButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.headline)
            .foregroundStyle(.white)
            .frame(maxWidth: .infinity, minHeight: Theme.buttonHeight)
            .background(Theme.danger, in: RoundedRectangle(cornerRadius: Theme.controlRadius))
            .opacity(configuration.isPressed ? 0.85 : (isEnabled ? 1 : 0.45))
    }
}

/// "Delete account" on a screen without the Account tab: the stage screens
/// (removed, declined, waiting on a request, the join form, the terms). App
/// Review asks that any account made in the app can be deleted in it
/// (guideline 5.1.1(v)), and a removed person has no other way in (ADR 0105).
struct DeleteAccountLink: View {
    @Environment(AppState.self) private var appState
    @State private var asking = false

    var body: some View {
        Button("Delete account") { asking = true }
            .font(.footnote)
            .foregroundStyle(Theme.danger)
            .frame(maxWidth: .infinity, minHeight: 44)
            .accessibilityIdentifier("deleteAccount")
            .sheet(isPresented: $asking) { DeleteAccountView(appState: appState) }
    }
}
