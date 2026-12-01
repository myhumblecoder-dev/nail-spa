import SwiftUI

/// Owner mode: five tabs, Today first (ux-design §3.4, ADR 0065).
struct OwnerTabs: View {
    let tabs: [OwnerTab]
    /// Tab, calendar month and pushed day in one place, so a link or push tap
    /// (`OwnerDestination`, routed by S4.3) lands on the same state the taps move.
    @State private var nav = OwnerNavigation()

    var body: some View {
        TabView(selection: $nav.tab) {
            ForEach(tabs, id: \.self) { tab in
                root(for: tab)
                    .tabItem { Label(tab.title, systemImage: tab.systemImage) }
                    .tag(tab)
            }
        }
        .environment(nav)
    }

    @ViewBuilder
    private func root(for tab: OwnerTab) -> some View {
        switch tab {
        case .today: TodayView()
        case .calendar: CalendarView()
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
