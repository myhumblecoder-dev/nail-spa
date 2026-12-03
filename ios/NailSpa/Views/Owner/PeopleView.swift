import SwiftUI

/// The People tab (ux-design §3.4, ADR 0065): segmented Clients · Requests.
/// The segment lives in the Router, so a request push, Today's "Needs you"
/// and a decided card's banner all land on Requests.
struct PeopleView: View {
    @Environment(Router.self) private var router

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
                // Client list and detail arrive with S8.2.
                TabPlaceholder(title: "People", detail: "Your clients will be listed here.")
            case .requests:
                RequestsListView()
            }
        }
        .background(Theme.bg.ignoresSafeArea())
        .navigationTitle("People")
    }
}
