import SwiftUI

/// Client mode's Account tab (ux-design §3.3, #52): the name, the legal
/// pages and support, Sign out, and Delete account two taps away (App Review
/// guideline 5.1.1(v)). There is no phone and no other sign-in to manage
/// (ADR 0110).
struct AccountView: View {
    let appState: AppState
    @State private var name: AccountNameModel
    @State private var deleting = false
    @FocusState private var nameFocused: Bool

    init(appState: AppState) {
        self.appState = appState
        _name = State(initialValue: AccountNameModel(appState: appState))
    }

    var body: some View {
        List {
            Section {
                TextField("Your name", text: $name.name)
                    .textContentType(.name)
                    .textInputAutocapitalization(.words)
                    .autocorrectionDisabled()
                    .submitLabel(.done)
                    .focused($nameFocused)
                    .onSubmit { Task { await name.save() } }
                    .accessibilityIdentifier("account.name")
                if name.canSave {
                    Button(name.isSaving ? "Saving…" : "Save name") {
                        nameFocused = false
                        Task { await name.save() }
                    }
                    .disabled(name.isSaving)
                    .accessibilityIdentifier("account.saveName")
                }
            } header: {
                Text("Your name")
            } footer: {
                if let problem = name.problem {
                    Text(problem)
                        .foregroundStyle(Theme.danger)
                        .accessibilityIdentifier("account.nameProblem")
                } else {
                    Text("How Yoyo sees you in the app.")
                }
            }

            LegalLinksSection()

            Section {
                Button("Sign out") { Task { await appState.signOut() } }
                    .accessibilityIdentifier("account.signOut")
            }

            #if DEBUG
            DeveloperSection()
            #endif

            // Last and on its own, so it is never the tap meant for Sign out.
            Section {
                Button("Delete account", role: .destructive) { deleting = true }
                    .accessibilityIdentifier("account.delete")
            } footer: {
                Text("Deletes your details and messages and cancels any upcoming visit.")
            }
        }
        .scrollDismissesKeyboard(.interactively)
        .navigationTitle("Account")
        .sheet(isPresented: $deleting) { DeleteAccountView(appState: appState) }
    }
}

/// Privacy, Terms and Support on the website (ADR 0110 §1), opened in the
/// browser. The same host as the API: the website and the API are one
/// Next.js project.
struct LegalLinksSection: View {
    var body: some View {
        Section { LegalLinkRows() }
    }
}

/// The rows of `LegalLinksSection`, for a section that holds more (Yoyo's
/// Settings › Legal, next to her studio terms).
struct LegalLinkRows: View {
    var body: some View {
        Group {
            ForEach(LegalLink.allCases, id: \.self) { link in
                if let url = link.url(base: AppConfig.apiBaseURL) {
                    Link(destination: url) {
                        HStack {
                            Text(link.title).foregroundStyle(Theme.ink)
                            Spacer()
                            Image(systemName: "arrow.up.right.square")
                                .foregroundStyle(Theme.secondary)
                                .accessibilityHidden(true)
                        }
                    }
                    .accessibilityIdentifier("account.\(link.rawValue)")
                }
            }
        }
    }
}

/// The website's legal and support pages (ADR 0110 §1).
enum LegalLink: String, CaseIterable {
    case privacy, terms, support

    var title: String {
        switch self {
        case .privacy: "Privacy policy"
        case .terms: "Terms of use"
        case .support: "Support"
        }
    }

    func url(base: URL) -> URL? {
        URL(string: "/\(rawValue)", relativeTo: base)?.absoluteURL
    }
}
