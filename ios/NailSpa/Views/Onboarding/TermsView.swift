import SwiftUI

/// `needs_terms` (ADR 0034): Yoyo's studio terms at the server's current
/// version, with links to the platform terms and privacy policy, accepted
/// together with one "I agree". The same screen stands in front of the tabs
/// when the version is bumped, because the stage says `needs_terms` again.
struct TermsView: View {
    @State private var model: TermsModel
    private let baseURL: URL

    init(api: APIClient, baseURL: URL, refreshMe: @escaping @MainActor () async -> Void) {
        _model = State(initialValue: TermsModel(api: api, refreshMe: refreshMe))
        self.baseURL = baseURL
    }

    var body: some View {
        ZStack {
            Theme.bg.ignoresSafeArea()
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    OnboardingHeader(
                        title: "Studio terms",
                        detail: "Please read Yoyo's terms. Agreeing also accepts the app's terms and privacy policy."
                    )

                    if let terms = model.terms {
                        Text(terms.studioTerms)
                            .font(.body)
                            .foregroundStyle(Theme.ink)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(16)
                            .background(Theme.card, in: RoundedRectangle(cornerRadius: Theme.cardRadius))
                            .overlay(RoundedRectangle(cornerRadius: Theme.cardRadius).stroke(Theme.border, lineWidth: 1))
                            .textSelection(.enabled)
                            .accessibilityIdentifier("terms.text")

                        links(terms)
                    } else if model.problem == nil {
                        ProgressView()
                            .frame(maxWidth: .infinity, minHeight: 120)
                    }

                    if let problem = model.problem {
                        OnboardingBanner(text: problem, identifier: "terms.problem")
                    }

                    if model.terms == nil, model.problem != nil {
                        Button("Try again") { Task { await model.load() } }
                            .buttonStyle(SecondaryButtonStyle())
                    }

                    Button(model.isAccepting ? "Saving…" : "I agree") {
                        Task { await model.agree() }
                    }
                    .buttonStyle(PrimaryButtonStyle())
                    // Nothing to agree to until the text (and its version) is on screen.
                    .disabled(model.terms == nil || model.isAccepting)
                    .accessibilityIdentifier("terms.agree")

                    SignOutButton()
                        .padding(.top, 8)
                }
                .padding(Theme.gutter)
            }
        }
        .task { await model.load() }
    }

    private func links(_ terms: Terms) -> some View {
        HStack(spacing: 16) {
            if let url = terms.platformTermsURL(base: baseURL) {
                Link("Terms", destination: url)
                    .accessibilityIdentifier("terms.platformLink")
            }
            if let url = terms.privacyURL(base: baseURL) {
                Link("Privacy", destination: url)
                    .accessibilityIdentifier("terms.privacyLink")
            }
        }
        .font(.body)
        .foregroundStyle(Theme.accent)
        .frame(minHeight: 44)
    }
}
