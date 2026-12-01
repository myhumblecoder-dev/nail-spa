import SwiftUI

/// My appointment, the client's home (ADR 0064, ux-design §3.3, §5): the
/// upcoming visit or "No visit booked.", and the Book sheet from here.
struct VisitView: View {
    @State private var store: VisitStore
    @State private var showingBook = false
    @Environment(\.dynamicTypeSize) private var typeSize
    let onMessageYoyo: () -> Void

    init(api: APIClient, onMessageYoyo: @escaping () -> Void) {
        _store = State(initialValue: VisitStore(api: api))
        self.onMessageYoyo = onMessageYoyo
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 24) {
                    if let paused = store.paused {
                        PausedNotice(message: paused, ownerName: store.ownerName, onMessage: onMessageYoyo)
                    }
                    content
                    pastVisits
                }
                .padding(Theme.gutter)
            }
            .background(Theme.bg.ignoresSafeArea())
            .refreshable { await store.refresh() }
            .navigationTitle("My appointment")
            // A large title this long truncates at accessibility sizes.
            .navigationBarTitleDisplayMode(typeSize.isAccessibilitySize ? .inline : .automatic)
            .toolbar {
                ToolbarItem(placement: .primaryAction) {
                    Button { showingBook = true } label: {
                        Label("Book a visit", systemImage: "calendar.badge.plus")
                    }
                    .accessibilityIdentifier("visit.bookToolbar")
                }
            }
            .sheet(isPresented: $showingBook) {
                BookView(store: store, onMessageYoyo: {
                    showingBook = false
                    onMessageYoyo()
                })
            }
        }
        .task { await store.refresh() }
    }

    @ViewBuilder
    private var content: some View {
        switch store.load {
        case .loading:
            AppointmentCardPlaceholder()
        case .failed:
            Text("Couldn't load your visit. Pull to refresh.")
                .font(.body)
                .foregroundStyle(Theme.secondary)
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityIdentifier("visit.error")
        case .loaded(let list):
            if let next = list.upcoming.first {
                AppointmentCard(booking: next, calendar: store.calendar)
            } else {
                VStack(alignment: .leading, spacing: 16) {
                    Text("No visit booked.")
                        .font(.title3.weight(.semibold))
                        .foregroundStyle(Theme.ink)
                    Button("Book a visit") { showingBook = true }
                        .buttonStyle(PrimaryButtonStyle())
                        .accessibilityIdentifier("visit.book")
                }
            }
        }
    }

    /// Placeholder until S9.7 lists past visits with paid/unpaid.
    private var pastVisits: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Past visits")
                .font(.title3.weight(.semibold))
                .foregroundStyle(Theme.ink)
                .accessibilityAddTraits(.isHeader)
            Text("Your past visits will show here.")
                .font(.footnote)
                .foregroundStyle(Theme.secondary)
        }
    }
}

/// ux §5, paused: the server's own words, and a way to reach Yoyo.
struct PausedNotice: View {
    let message: String
    let ownerName: String
    let onMessage: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(message)
                .font(.body)
                .foregroundStyle(Theme.accentInk)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("paused.message")
            Button("Message \(ownerName)", action: onMessage)
                .buttonStyle(SecondaryButtonStyle())
        }
        .padding(Theme.cardPadding)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.accentWash, in: RoundedRectangle(cornerRadius: Theme.cardRadius))
    }
}
