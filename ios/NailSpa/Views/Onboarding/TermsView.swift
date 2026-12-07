import SwiftUI

/// `needs_terms` (ADR 0034): Yoyo's studio terms at the server's current
/// version, with links to the platform terms and privacy policy, accepted
/// together with one "I agree". The same screen stands in front of the tabs
/// when the version is bumped, because the stage says `needs_terms` again.
/// With no name on the server, a required **Your name** field sits above
/// "I agree" (ux-design §4.2a, ADR 0110).
struct TermsView: View {
    @State private var model: TermsModel
    @FocusState private var nameFocused: Bool
    private let baseURL: URL

    init(
        api: APIClient, baseURL: URL, asksName: Bool, name: String,
        refreshMe: @escaping @MainActor () async -> Void
    ) {
        _model = State(initialValue: TermsModel(api: api, asksName: asksName, name: name, refreshMe: refreshMe))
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

                    if model.asksName {
                        nameField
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
                    DeleteAccountLink()
                }
                .padding(Theme.gutter)
            }
            .scrollDismissesKeyboard(.interactively)
        }
        .task { await model.load() }
        // A refusal about the name puts the keyboard back in its field.
        .onChange(of: model.nameProblem) { _, problem in
            if problem != nil { nameFocused = true }
        }
    }

    private var nameField: some View {
        VStack(alignment: .leading, spacing: 6) {
            OnboardingField(label: "Your name") {
                TextField("Your name", text: $model.name)
                    .textContentType(.name)
                    .textInputAutocapitalization(.words)
                    .autocorrectionDisabled()
                    .submitLabel(.done)
                    .focused($nameFocused)
                    .accessibilityIdentifier("terms.name")
            }
            if let problem = model.nameProblem {
                Text(problem)
                    .font(.footnote)
                    .foregroundStyle(Theme.accentInk)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("terms.nameProblem")
            }
        }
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
