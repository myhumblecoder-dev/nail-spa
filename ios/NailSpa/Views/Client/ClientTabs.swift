import SwiftUI

/// Client mode (ux-design §3.3, ADR 0064). `tabs` comes from `StageScreen`,
/// so Invite is simply not in the list for anyone who cannot invite (ADR 0066).
struct ClientTabs: View {
    let tabs: [ClientTab]
    @Environment(AppState.self) private var appState
    @State private var selection: ClientTab = .visit

    var body: some View {
        TabView(selection: $selection) {
            ForEach(tabs, id: \.self) { tab in
                root(for: tab)
                    .tabItem { Label(tab.title, systemImage: tab.systemImage) }
                    .tag(tab)
            }
        }
    }

    @ViewBuilder
    private func root(for tab: ClientTab) -> some View {
        switch tab {
        case .visit: VisitView(api: appState.api) { selection = .messages }
        case .messages: TabPlaceholder(title: "Messages", detail: "Your thread with Yoyo.")
        case .invite: TabPlaceholder(title: "Invite a friend", detail: "Invite a friend to book with Yoyo.")
        case .account: ClientAccountView()
        }
    }
}

/// Account (placeholder): enough to sign out, and in Debug to switch persona.
private struct ClientAccountView: View {
    @Environment(AppState.self) private var appState

    var body: some View {
        NavigationStack {
            List {
                Section {
                    if let name = appState.me?.name { LabeledContent("Name", value: name) }
                    if let phone = appState.me?.phoneMasked { LabeledContent("Phone", value: phone) }
                    Button("Sign out") { Task { await appState.signOut() } }
                }
                #if DEBUG
                DeveloperSection()
                #endif
            }
            .navigationTitle("Account")
        }
    }
}
