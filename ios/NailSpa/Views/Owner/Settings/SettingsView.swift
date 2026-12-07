import SwiftUI

/// Yoyo's Settings tab (ux-design §3.4, S9.8): one grouped list. Studio
/// (Menu, Hours & rules, Days off) · Joining (Secret phrase, Invite expiry)
/// · Money (Venmo handle, Payments log) · Home (Address & arrival notes) ·
/// Legal (Studio terms, the website's pages) · Account (Sign out, why there
/// is no Delete) · Developer in Debug.
///
/// The address is never on this list, only behind Home (ADR 0110): the row
/// says whether one is set.
struct SettingsView: View {
    @Environment(AppState.self) private var appState
    @Environment(\.scenePhase) private var scenePhase

    private var store: OwnerSettingsStore { appState.ownerSettings }
    private var settings: OwnerSettings? { store.settings }

    var body: some View {
        List {
            if settings == nil, let problem = store.problem {
                Section {
                    OwnerErrorBanner(message: problem) { Task { await store.load() } }
                        .listRowInsets(EdgeInsets())
                }
            }

            Section("Studio") {
                row(.menu, id: "settings.menu")
                row(.hours, value: settings.map(hours), id: "settings.hours")
                row(.daysOff, id: "settings.daysOff")
            }

            Section("Joining") {
                row(.joining, title: "Secret phrase", value: settings?.secretPhrase, id: "settings.phrase")
                row(.joining, title: "Invite expiry", value: settings.map { days($0.inviteTtlDays) }, id: "settings.inviteExpiry")
            }

            Section("Money") {
                row(.money, value: settings.map { $0.venmoHandle.map { "@\($0)" } ?? "Not set" }, id: "settings.venmo")
                row(.payments, id: "settings.payments")
            }

            Section("Home") {
                row(.home, value: settings.map { $0.address == nil ? "Not set" : "Set" }, id: "settings.home")
            }

            Section("Legal") {
                row(.legal, value: settings.map { "Version \($0.termsVersion)" }, id: "settings.terms")
                LegalLinkRows()
            }

            Section("Account") {
                Button("Sign out") { Task { await appState.signOut() } }
                    .accessibilityIdentifier("settings.signOut")
            }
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
        .refreshable { await store.load() }
        .task { await store.load() }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active, store.settings == nil { Task { await store.load() } }
        }
    }

    private func hours(_ s: OwnerSettings) -> String {
        "\(SettingsForm.timeLabel(s.dayStartMinute))–\(SettingsForm.timeLabel(s.dayEndMinute))"
    }

    private func days(_ n: Int) -> String { n == 1 ? "1 day" : "\(n) days" }

    /// Through the tab's path, like every other owner screen, so the
    /// Router's stack and what is on screen stay one thing.
    private func row(_ page: SettingsPage, title: String? = nil, value: String? = nil, id: String) -> some View {
        NavigationLink(value: Destination.settings(page)) {
            LabeledContent(title ?? page.title) {
                if let value { Text(value).lineLimit(1) }
            }
        }
        .accessibilityIdentifier(id)
    }
}

/// The pages under Settings (`Destination.settings`).
enum SettingsPage: Hashable {
    case menu
    /// Add (nil) or edit one menu item.
    case service(OwnerService?)
    case hours
    case daysOff
    case joining
    case money
    case payments
    case home
    case legal

    var title: String {
        switch self {
        case .menu: "Menu"
        case .service(let service): service == nil ? "New service" : "Edit service"
        case .hours: "Hours & rules"
        case .daysOff: "Days off"
        case .joining: "Joining"
        case .money: "Venmo handle"
        case .payments: "Payments log"
        case .home: "Address & arrival notes"
        case .legal: "Studio terms"
        }
    }

    var identifier: String {
        switch self {
        case .menu: "menu"
        case .service(let service): "service.\(service?.id ?? "new")"
        case .hours: "hours"
        case .daysOff: "daysOff"
        case .joining: "joining"
        case .money: "money"
        case .payments: "payments"
        case .home: "home"
        case .legal: "legal"
        }
    }

    @MainActor @ViewBuilder
    var view: some View {
        switch self {
        case .menu: MenuView()
        case .service(let service): ServiceEditView(service: service)
        case .hours: HoursRulesView()
        case .daysOff: DaysOffView()
        case .joining: JoiningView()
        case .money: MoneyView()
        case .payments: PaymentsLogView()
        case .home: HomeView()
        case .legal: LegalView()
        }
    }
}
