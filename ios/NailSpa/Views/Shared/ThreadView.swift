import SwiftUI

/// A thread between one client and Yoyo, used by both roles (S10.3, ADR
/// 0012): the client's Messages tab, and Yoyo's Messages › thread. Refreshed
/// on appear, on pull and when a push for this thread arrives; no polling.
struct ThreadView: View {
    @State private var store: ThreadStore
    @State private var draft = ""
    @FocusState private var composerFocused: Bool
    /// The message the Report sheet is open for.
    @State private var reporting: Message?
    @Environment(Router.self) private var router
    /// Yoyo's inbox, so opening a thread clears its dot and the tab badge.
    @Environment(InboxStore.self) private var inbox: InboxStore?

    init(ref: ThreadRef, api: APIClient) {
        _store = State(initialValue: ThreadStore(ref: ref, api: api))
    }

    var body: some View {
        content
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            // A tap anywhere on the messages puts the keyboard away (#196),
            // empty thread included. Simultaneous, so a bubble's long press,
            // a retry or "Load earlier messages" still gets its tap.
            .contentShape(Rectangle())
            .simultaneousGesture(TapGesture().onEnded { composerFocused = false })
            .background(Theme.bg.ignoresSafeArea())
            .safeAreaInset(edge: .bottom) { bottomBar }
            .overlay(alignment: .top) { reportLine }
            .confirmationDialog(
                "Report this message?",
                isPresented: Binding(get: { reporting != nil }, set: { if !$0 { reporting = nil } }),
                titleVisibility: .visible,
                presenting: reporting
            ) { message in
                // One tap either way: a reason is optional (ADR 0113).
                ForEach(ReportReason.allCases, id: \.self) { reason in
                    Button(reason.label) { report(message, reason) }
                        .accessibilityIdentifier("report.reason.\(reason.rawValue)")
                }
                Button("Report without a reason") { report(message, nil) }
                    .accessibilityIdentifier("report.noReason")
                Button("Cancel", role: .cancel) {}
            } message: { _ in
                Text(isOwner
                     ? "It's kept on record. The message stays in this thread."
                     : "Pick a reason if you like. We look at every report within a day.")
            }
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
                                MessageBubble(
                                    text: message.body, mine: store.row(message) == .mine, time: time,
                                    onReport: MessageReport.canReport(message, in: store.ref)
                                        ? { reporting = message } : nil
                                )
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
            // Dragging the messages takes the keyboard down with the finger,
            // as in Messages (#196).
            .scrollDismissesKeyboard(.interactively)
            .accessibilityIdentifier("thread.messages")
            .refreshable { await reload() }
            // New messages (a send, a push) scroll into view; paging back
            // prepends, which leaves the last message where it was.
            .onChange(of: state.messages.last?.id) { proxy.scrollTo(Self.bottom, anchor: .bottom) }
            .onChange(of: state.outgoing.count) { proxy.scrollTo(Self.bottom, anchor: .bottom) }
        }
    }

    private static let bottom = "thread.bottom"

    private func report(_ message: Message, _ reason: ReportReason?) {
        Task { await store.report(message, reason: reason) }
    }

    /// The quiet confirmation (or why it didn't go): a line at the top of the
    /// thread that goes by itself, nothing to dismiss.
    @ViewBuilder
    private var reportLine: some View {
        if let result = store.reportResult {
            Text(result.text)
                .font(.footnote.weight(.semibold))
                .foregroundStyle(Theme.ink)
                .multilineTextAlignment(.center)
                .padding(.vertical, 8)
                .padding(.horizontal, 14)
                .background(Theme.card, in: Capsule())
                .overlay { Capsule().stroke(Theme.border, lineWidth: 1) }
                .padding(.top, 8)
                .padding(.horizontal, Theme.gutter)
                .transition(.opacity)
                .accessibilityIdentifier(result == .reported ? "report.done" : "report.failed")
                .task(id: result) {
                    AccessibilityNotification.Announcement(result.text).post()
                    try? await Task.sleep(for: .seconds(4))
                    if !Task.isCancelled { withAnimation { store.clearReportResult() } }
                }
        }
    }

    @ViewBuilder
    private var bottomBar: some View {
        if store.canReply {
            VStack(spacing: 0) {
                if let notice = store.notice {
                    Text(notice).font(.footnote).foregroundStyle(Theme.danger).padding(.horizontal, Theme.gutter)
                }
                Composer(
                    text: $draft,
                    focus: $composerFocused,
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
