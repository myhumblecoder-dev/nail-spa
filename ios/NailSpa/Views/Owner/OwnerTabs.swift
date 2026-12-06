import SwiftUI

/// Owner mode: five tabs, Today first (ux-design §3.4, ADR 0065). The
/// selected tab and each tab's stack live in the `Router`, so a push tap or
/// link can land on People › Requests › that card.
struct OwnerTabs: View {
    let tabs: [OwnerTab]
    @Environment(Router.self) private var router
    /// Here rather than in the Messages tab, because the tab's badge (unread
    /// threads, ux-design §3.4) shows whichever tab is selected.
    @State private var inbox: InboxStore
    /// Here for the same reason: the People badge is the Ready list's length.
    @State private var requests: RequestsStore

    init(tabs: [OwnerTab], api: APIClient) {
        self.tabs = tabs
        _inbox = State(initialValue: InboxStore(api: api))
        _requests = State(initialValue: RequestsStore(api: api))
    }

    var body: some View {
        @Bindable var router = router
        TabView(selection: $router.ownerTab) {
            ForEach(tabs, id: \.self) { tab in
                NavigationStack(path: path(for: tab)) {
                    root(for: tab)
                        .navigationDestination(for: Destination.self) { RouteDestinationView(destination: $0) }
                }
                .tabItem { Label(tab.title, systemImage: tab.systemImage) }
                .badge(badge(for: tab))
                .tag(tab)
            }
        }
        .environment(inbox)
        .environment(requests)
        .routeBanner()
        .task { await inbox.refresh() }
        .task { await requests.refresh(.ready) }
        // A client's message arriving while another tab is open still
        // updates the badge.
        .onChange(of: router.messagePings) { Task { await inbox.refresh() } }
        // Likewise a new request card, for the People badge and its list.
        .onChange(of: router.requestPings) {
            Task {
                await requests.refresh(.ready)
                if router.requestsFilter != .ready { await requests.refresh(router.requestsFilter) }
            }
        }
    }

    /// People and Messages only (ux-design §3.4, ADR 0065).
    private func badge(for tab: OwnerTab) -> Int {
        switch tab {
        case .people: requests.readyCount
        case .messages: inbox.inbox.unreadThreads
        default: 0
        }
    }

    private func path(for tab: OwnerTab) -> Binding<[Destination]> {
        Binding(get: { router.ownerPaths[tab] ?? [] }, set: { router.ownerPaths[tab] = $0 })
    }

    @ViewBuilder
    private func root(for tab: OwnerTab) -> some View {
        switch tab {
        case .today: TodayView()
        case .calendar: CalendarView()
        case .people: PeopleView()
        case .messages: ThreadsListView()
        case .settings: OwnerSettingsView()
        }
    }
}

/// Settings (placeholder until the studio settings land): Account › Sign
/// out, the legal pages, why there is no Delete account, and Developer in
/// Debug.
private struct OwnerSettingsView: View {
    @Environment(AppState.self) private var appState

    var body: some View {
        List {
            Section("Account") {
                Button("Sign out") { Task { await appState.signOut() } }
                    .accessibilityIdentifier("settings.signOut")
            }
            LegalLinksSection()
            // The server refuses the owner (`owner_cannot_delete`, ADR 0105):
            // the studio would be left with no owner for good. Saying so
            // beats a button that can only fail.
            Section {
                Text(DeleteCopy.ownerCannotDelete)
                    .font(.footnote)
                    .foregroundStyle(Theme.secondary)
                    .accessibilityIdentifier("settings.ownerCannotDelete")
            } header: {
                Text("Delete account")
            }
            #if DEBUG
            DeveloperSection()
            #endif
        }
        .navigationTitle("Settings")
    }
}
