import SwiftUI

/// The People tab (ux-design §3.4, ADR 0065): segmented Clients · Requests.
/// The segment lives in the Router, so a request push, Today's "Needs you"
/// and a decided card's banner all land on Requests.
struct PeopleView: View {
    @Environment(Router.self) private var router
    @Environment(AppState.self) private var appState
    @State private var inviting = false

    var body: some View {
        @Bindable var router = router
        VStack(spacing: 0) {
            Picker("Show", selection: $router.peopleSection) {
                ForEach(PeopleSection.allCases, id: \.self) { section in
                    Text(section.title).tag(section)
                }
            }
            .pickerStyle(.segmented)
            .padding(.horizontal, Theme.gutter)
            .padding(.vertical, 8)
            .accessibilityIdentifier("people.section")

            switch router.peopleSection {
            case .clients:
                ClientsListView()
            case .requests:
                RequestsListView()
            }
        }
        .background(Theme.bg.ignoresSafeArea())
        .navigationTitle("People")
        .toolbar {
            // ux-design §3.4: "Invite a friend" (+) adds a level-1 friend.
            ToolbarItem(placement: .primaryAction) {
                Button { inviting = true } label: {
                    Image(systemName: "plus")
                }
                .accessibilityLabel("Invite a friend")
                .accessibilityIdentifier("people.invite")
            }
        }
        // The same Invite screen a level-1 client has (S6.3); the server
        // makes Yoyo's invitee level 1 (her depth + 1).
        .sheet(isPresented: $inviting) {
            NavigationStack {
                InviteView(api: appState.api)
                    .toolbar {
                        ToolbarItem(placement: .cancellationAction) {
                            Button("Done") { inviting = false }
                                .accessibilityIdentifier("invite.done")
                        }
                    }
            }
        }
    }
}
