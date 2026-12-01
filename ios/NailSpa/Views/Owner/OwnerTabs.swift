import SwiftUI

/// Owner mode: five tabs, Today first (ux-design §3.4, ADR 0065). The
/// selected tab and each tab's stack live in the `Router`, so a push tap or
/// link can land on People › Requests › that card.
struct OwnerTabs: View {
    let tabs: [OwnerTab]
    @Environment(Router.self) private var router

    var body: some View {
        @Bindable var router = router
        TabView(selection: $router.ownerTab) {
            ForEach(tabs, id: \.self) { tab in
                NavigationStack(path: path(for: tab)) {
                    root(for: tab)
                        .navigationDestination(for: Destination.self) { RouteDestinationView(destination: $0) }
                }
                .tabItem { Label(tab.title, systemImage: tab.systemImage) }
                .tag(tab)
            }
        }
        .routeBanner()
    }

    private func path(for tab: OwnerTab) -> Binding<[Destination]> {
        Binding(get: { router.ownerPaths[tab] ?? [] }, set: { router.ownerPaths[tab] = $0 })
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
