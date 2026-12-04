import SwiftUI

/// Signed out (ux-design §3.1). Apple first, beside Google (guideline 4.8).
/// Both are placeholders until the sign-in stories wire them; in Debug the
/// persona picker below them is how every stage is reached.
struct SignInView: View {
    var body: some View {
        ZStack {
            Theme.bg.ignoresSafeArea()
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("Nail Spa")
                            .font(.largeTitle.bold())
                            .foregroundStyle(Theme.ink)
                        Text("Book with Yoyo — by invitation.")
                            .font(.body)
                            .foregroundStyle(Theme.secondary)
                    }
                    .padding(.top, 48)
                    .padding(.bottom, 16)

                    SignInButtons()
                }
                .padding(Theme.gutter)
            }
        }
    }
}

/// The sign-in choices, on the sign-in screen and on an invite's landing
/// (ux-design §4.1: "Continue with Apple / Google" under the invitation).
struct SignInButtons: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Button {} label: {
                Label("Sign in with Apple", systemImage: "apple.logo")
            }
            .buttonStyle(PrimaryButtonStyle())
            .disabled(true)
            .accessibilityHint("Not available yet")

            Button {} label: {
                Label("Sign in with Google", systemImage: "g.circle")
            }
            .buttonStyle(SecondaryButtonStyle())
            .disabled(true)
            .accessibilityHint("Not available yet")

            #if DEBUG
            PersonaPickerView()
                .padding(.top, 24)
            #endif
        }
    }
}
