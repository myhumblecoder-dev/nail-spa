import SwiftUI

/// My appointment, the client's home (ADR 0064, ux-design §3.3, §4.5, §4.9,
/// §5): the pay card while a visit is owed, the upcoming visit with Change and
/// Cancel, or "No visit booked.", and past visits underneath.
struct VisitView: View {
    @State private var store: VisitStore
    @State private var vouches: VouchAsksStore
    @State private var sheet: BookSheet?
    @State private var confirmingCancel: Booking?
    @Environment(Router.self) private var router
    @Environment(AppState.self) private var appState
    @Environment(\.dynamicTypeSize) private var typeSize
    let onMessageYoyo: () -> Void

    init(api: APIClient, onMessageYoyo: @escaping () -> Void) {
        _store = State(initialValue: VisitStore(api: api))
        _vouches = State(initialValue: VouchAsksStore(api: api))
        self.onMessageYoyo = onMessageYoyo
    }

    /// The Book sheet, new or moving the visit shown on the card.
    private enum BookSheet: Identifiable {
        case book
        case change(Booking)

        var id: String {
            switch self {
            case .book: "book"
            case .change(let booking): "change-\(booking.id)"
            }
        }

        var changing: Booking? {
            if case .change(let booking) = self { return booking }
            return nil
        }
    }

    /// The tab's NavigationStack is the Router's (ClientTabs), so routed
    /// destinations push onto it; this view is only the stack's root.
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                // Just admitted through an invite (ux-design §4.1).
                if appState.invite.showsWelcome {
                    WelcomeCard { appState.dismissInviteWelcome() }
                }
                // Someone named her on a join request (ux §4.3): first, since
                // the request waits on her answer.
                ForEach(vouches.asks) { ask in
                    VouchCardView(ask: ask) { router.open(.confirmation(id: ask.id)) }
                }
                if let paused = store.paused {
                    PausedNotice(message: paused, ownerName: store.ownerName, onMessage: onMessageYoyo)
                }
                if let error = store.error {
                    Text(error)
                        .font(.body)
                        .foregroundStyle(Theme.accentInk)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(12)
                        .background(Theme.accentWash, in: RoundedRectangle(cornerRadius: Theme.controlRadius))
                        .accessibilityIdentifier("visit.actionError")
                }
                ForEach(owed) { booking in
                    PayCard(booking: booking, studio: store.studio, calendar: store.calendar)
                }
                content
                if case .loaded(let list) = store.load {
                    PastVisitsView(visits: PastVisitWord.listed(list.past), calendar: store.calendar)
                }
            }
            .padding(Theme.gutter)
        }
        .background(Theme.bg.ignoresSafeArea())
        .refreshable { await refresh() }
        .navigationTitle("My appointment")
        // A large title this long truncates at accessibility sizes.
        .navigationBarTitleDisplayMode(typeSize.isAccessibilitySize ? .inline : .automatic)
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button { sheet = .book } label: {
                    Label("Book a visit", systemImage: "calendar.badge.plus")
                }
                .accessibilityIdentifier("visit.bookToolbar")
            }
        }
        .sheet(item: $sheet) { sheet in
            BookView(store: store, changing: sheet.changing, onMessageYoyo: {
                self.sheet = nil
                onMessageYoyo()
            })
        }
        .alert(
            confirmingCancel.map { SlotFormatter.cancelQuestion($0, in: store.calendar) } ?? "",
            isPresented: Binding(get: { confirmingCancel != nil }, set: { if !$0 { confirmingCancel = nil } }),
            presenting: confirmingCancel
        ) { booking in
            Button("Cancel visit", role: .destructive) {
                Task { await store.cancel(booking) }
            }
            Button("Keep it", role: .cancel) {}
        }
        // Runs again each time Visit reappears, e.g. back from answering.
        .task { await refresh() }
        // A push or link about the booking (Yoyo moved or cancelled it) may
        // land while this is already showing (#108).
        .onChange(of: router.visitReloads) { Task { await store.refresh() } }
        // A vouch ask arrived or was answered (S7.6; no polling, ADR 0012).
        .onChange(of: router.vouchPings) { Task { await vouches.refresh() } }
    }

    private func refresh() async {
        async let visit: Void = store.refresh()
        async let asks: Void = vouches.refresh()
        _ = await (visit, asks)
    }

    /// Visits the server says are owed, newest first: today's that has ended
    /// as well as past ones.
    private var owed: [Booking] {
        guard case .loaded(let list) = store.load else { return [] }
        return (list.upcoming + list.past).filter(\.canPay)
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
                VStack(alignment: .leading, spacing: 12) {
                    AppointmentCard(booking: next, calendar: store.calendar)
                    actions(for: next)
                }
            } else {
                VStack(alignment: .leading, spacing: 16) {
                    // After a cancel, the confirmation stands in for "No visit booked." (ux §4.5).
                    Text(store.notice ?? "No visit booked.")
                        .font(.title3.weight(.semibold))
                        .foregroundStyle(Theme.ink)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier(store.notice == nil ? "visit.empty" : "visit.notice")
                    Button("Book a visit") { sheet = .book }
                        .buttonStyle(PrimaryButtonStyle())
                        .accessibilityIdentifier("visit.book")
                }
            }
        }
    }

    /// Change and Cancel only when the server's `canChange` allows; on the
    /// visit day, a message to Yoyo instead (ADR 0007, ADR 0092).
    @ViewBuilder
    private func actions(for booking: Booking) -> some View {
        switch VisitActions.for(booking, ownerName: store.ownerName) {
        case .changeOrCancel:
            VStack(spacing: 4) {
                Button("Change") { sheet = .change(booking) }
                    .buttonStyle(SecondaryButtonStyle())
                    .accessibilityIdentifier("visit.change")
                Button("Cancel visit") { confirmingCancel = booking }
                    .font(.body.weight(.medium))
                    .foregroundStyle(Theme.danger)
                    .frame(maxWidth: .infinity, minHeight: 44)
                    .disabled(store.isCancelling)
                    .accessibilityIdentifier("visit.cancel")
            }
        case .messageOwner(let text):
            VStack(alignment: .leading, spacing: 12) {
                Text(text)
                    .font(.body)
                    .foregroundStyle(Theme.ink)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("visit.sameDay")
                Button("Message \(store.ownerName)", action: onMessageYoyo)
                    .buttonStyle(SecondaryButtonStyle())
                    .accessibilityIdentifier("visit.messageOwner")
            }
        case .none:
            EmptyView()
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
