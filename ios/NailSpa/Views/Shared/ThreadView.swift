import SwiftUI

/// A thread between one client and Yoyo, used by both roles (S10.3, ADR
/// 0012): the client's Messages tab, and Yoyo's Messages › thread. Refreshed
/// on appear, on pull and when a push for this thread arrives; no polling.
struct ThreadView: View {
    @State private var store: ThreadStore
    @State private var draft = ""
    @Environment(Router.self) private var router
    /// Yoyo's inbox, so opening a thread clears its dot and the tab badge.
    @Environment(InboxStore.self) private var inbox: InboxStore?

    init(ref: ThreadRef, api: APIClient) {
        _store = State(initialValue: ThreadStore(ref: ref, api: api))
    }

    var body: some View {
        content
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Theme.bg.ignoresSafeArea())
            .safeAreaInset(edge: .bottom) { bottomBar }
            .navigationTitle(store.otherName ?? (isOwner ? "" : "Messages"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if case .client(let id) = store.ref {
                    ToolbarItem(placement: .primaryAction) {
                        NavigationLink("View client", value: Destination.client(id: id))
                            .accessibilityIdentifier("thread.viewClient")
                    }
                }
            }
            .task {
                let inbox = inbox
                store.onRead = { inbox?.markRead($0) }
                await reload()
            }
            .onChange(of: router.messagePings) {
                guard router.reloadsOnPing(store.ref) else { return }
                Task { await reload() }
            }
    }

    private var isOwner: Bool {
        if case .client = store.ref { return true }
        return false
    }

    private func reload() async {
        await store.refresh()
        // A routed thread whose client is gone: back to the inbox with the
        // ux-design §4.10 banner.
        if case .client(let id) = store.ref, let error = store.fetchError {
            router.detailFetchFailed(error, for: .thread(clientId: id))
        }
    }

    @ViewBuilder
    private var content: some View {
        let state = store.state
        if store.load == .loading && state.messages.isEmpty && state.outgoing.isEmpty {
            ProgressView().accessibilityIdentifier("thread.loading")
        } else if store.load == .failed {
            VStack(spacing: 12) {
                Text("Couldn't load messages.")
                    .font(.body)
                    .foregroundStyle(Theme.secondary)
                Button("Try again") { Task { await reload() } }
                    .buttonStyle(SecondaryButtonStyle())
                    .frame(maxWidth: 200)
            }
            .padding(Theme.gutter)
            .accessibilityIdentifier("thread.error")
        } else if state.messages.isEmpty && state.outgoing.isEmpty {
            Text(isOwner ? "No messages yet." : "Say hi to \(store.otherName ?? "Yoyo") — questions about your visit, colours, anything.")
                .font(.body)
                .foregroundStyle(Theme.secondary)
                .multilineTextAlignment(.center)
                .padding(Theme.gutter * 2)
                .accessibilityIdentifier("thread.empty")
        } else {
            messages(state)
        }
    }

    private func messages(_ state: ThreadState) -> some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(spacing: 10) {
                    if state.olderCursor != nil {
                        Button(store.isLoadingOlder ? "Loading…" : "Load earlier messages") {
                            Task { await store.loadOlder() }
                        }
                        .font(.footnote.weight(.semibold))
                        .disabled(store.isLoadingOlder)
                        .accessibilityIdentifier("thread.loadOlder")
                    }
                    ForEach(state.messages) { message in
                        let time = MessageTime.label(message.createdAt, in: store.calendar)
                        Group {
                            switch store.row(message) {
                            case .notice:
                                SystemLine(text: message.body, time: time)
                            case .mine, .theirs:
                                MessageBubble(text: message.body, mine: store.row(message) == .mine, time: time)
                            }
                        }
                        .id(message.id)
                    }
                    ForEach(state.outgoing) { pending in
                        MessageBubble(
                            text: pending.body, mine: true, time: "",
                            delivery: pending.failed ? .failed : .sending,
                            onRetry: { Task { await store.retry(pending.id) } }
                        )
                        .id(pending.id)
                    }
                    Color.clear.frame(height: 1).id(Self.bottom)
                }
                .padding(Theme.gutter)
            }
            .defaultScrollAnchor(.bottom)
            .refreshable { await reload() }
            // New messages (a send, a push) scroll into view; paging back
            // prepends, which leaves the last message where it was.
            .onChange(of: state.messages.last?.id) { proxy.scrollTo(Self.bottom, anchor: .bottom) }
            .onChange(of: state.outgoing.count) { proxy.scrollTo(Self.bottom, anchor: .bottom) }
        }
    }

    private static let bottom = "thread.bottom"

    @ViewBuilder
    private var bottomBar: some View {
        if store.canReply {
            VStack(spacing: 0) {
                if let notice = store.notice {
                    Text(notice).font(.footnote).foregroundStyle(Theme.danger).padding(.horizontal, Theme.gutter)
                }
                Composer(
                    text: $draft,
                    placeholder: isOwner ? "Reply" : "Message \(store.otherName ?? "Yoyo")"
                ) { body in
                    Task { await store.send(body) }
                }
            }
            .disabled(store.load != .loaded)
        } else {
            Text(store.notice ?? ThreadStore.readOnlyNotice)
                .font(.footnote)
                .foregroundStyle(Theme.secondary)
                .multilineTextAlignment(.center)
                .frame(maxWidth: .infinity)
                .padding(Theme.gutter)
                .background(Theme.card)
                .accessibilityIdentifier("thread.readOnly")
        }
    }
}
