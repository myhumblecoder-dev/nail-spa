import AuthenticationServices
import SwiftUI

/// Signed out (ux-design §3.1). Sign in with Apple is the only way in
/// (ADR 0110); in Debug the persona picker below it reaches every stage
/// without an Apple ID.
struct SignInView: View {
    let appState: AppState

    init(appState: AppState) {
        self.appState = appState
    }

    var body: some View {
        ZStack {
            Theme.bg.ignoresSafeArea()
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("Yo Candy Nails")
                            .font(.largeTitle.bold())
                            .foregroundStyle(Theme.ink)
                        Text("Book with Yoyo — by invitation.")
                            .font(.body)
                            .foregroundStyle(Theme.secondary)
                    }
                    .padding(.top, 48)
                    .padding(.bottom, 16)

                    // After a deletion the server confirmed (ux-design §4.8).
                    if let notice = appState.signedOutNotice {
                        OnboardingBanner(text: notice, identifier: "signIn.notice")
                    }

                    SignInButtons(appState: appState)
                }
                .padding(Theme.gutter)
            }
        }
    }
}

/// The sign-in choice, on the sign-in screen and under an invite's landing
/// (ux-design §4.1: "Kara invited you…" → **Sign in with Apple**).
struct SignInButtons: View {
    @Environment(\.colorScheme) private var colorScheme
    @State private var model: AppleSignInModel

    init(appState: AppState) {
        _model = State(initialValue: AppleSignInModel(appState: appState))
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            // Apple's own button, as the Human Interface Guidelines
            // ask: its wording, logo and contrast are Apple's to set.
            SignInWithAppleButton(.signIn) { request in
                model.begin()
                // The email is used only when Apple marks it verified,
                // for the block list (ADR 0078); the name is offered
                // as the person's name in the studio.
                request.requestedScopes = [.fullName, .email]
            } onCompletion: { result in
                let credential = result.flatMap(AppleCredential.from)
                Task { await model.finish(credential) }
            }
            .signInWithAppleButtonStyle(colorScheme == .dark ? .white : .black)
            .frame(height: 50)
            .clipShape(RoundedRectangle(cornerRadius: Theme.controlRadius))
            .disabled(model.isWorking)
            .opacity(model.isWorking ? 0.6 : 1)
            .accessibilityIdentifier("signIn.apple")

            if model.isWorking {
                ProgressView()
                    .frame(maxWidth: .infinity)
                    .accessibilityLabel("Signing in")
            }

            if case .failed(let message) = model.status {
                OnboardingBanner(text: message, identifier: "signIn.problem")
            }

            #if DEBUG
            PersonaPickerView()
                .padding(.top, 24)
            #endif
        }
    }
}
