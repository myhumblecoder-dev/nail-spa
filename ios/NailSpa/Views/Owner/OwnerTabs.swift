import SwiftUI

/// Owner mode: five tabs, Today first (ux-design §3.4, ADR 0065).
struct OwnerTabs: View {
    let tabs: [OwnerTab]
    @State private var selection: OwnerTab = .today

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
    private func root(for tab: OwnerTab) -> some View {
        switch tab {
        case .today: TabPlaceholder(title: "Today", detail: "Today's client and what needs you.")
        case .calendar: TabPlaceholder(title: "Calendar", detail: "Bookings and days off.")
        case .people: TabPlaceholder(title: "People", detail: "Clients and requests.")
        case .messages: TabPlaceholder(title: "Messages", detail: "Threads with your clients.")
        case .settings: OwnerSettingsView()
        }
    }
}

/// Settings (placeholder): the Account › Sign out row, and Developer in Debug.
private struct OwnerSettingsView: View {
    @Environment(AppState.self) private var appState

    var body: some View {
        NavigationStack {
            List {
                Section("Account") {
                    Button("Sign out") { Task { await appState.signOut() } }
                }
                #if DEBUG
                DeveloperSection()
                #endif
            }
            .navigationTitle("Settings")
        }
    }
}
