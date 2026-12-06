import SwiftUI

/// Yoyo's Messages tab (ux-design §3.4, ADR 0065): one row per client with
/// messages, in the server's order (unread first, then the latest). A row
/// opens the thread; the thread has "View client".
struct ThreadsListView: View {
    @Environment(InboxStore.self) private var store

    var body: some View {
        content
            .background(Theme.bg.ignoresSafeArea())
            .navigationTitle("Messages")
            // Also when coming back from a thread, which may have changed it.
            .onAppear { Task { await store.refresh() } }
            // A push's refresh is OwnerTabs', which owns the shared store.
    }

    @ViewBuilder
    private var content: some View {
        switch store.load {
        case .loading where store.inbox.threads.isEmpty:
            List(0..<3, id: \.self) { _ in RowPlaceholder() }
                .listStyle(.plain)
                .accessibilityIdentifier("threads.loading")
        case .failed where store.inbox.threads.isEmpty:
            VStack(spacing: 12) {
                Text("Couldn't load your messages.")
                    .font(.body)
                    .foregroundStyle(Theme.secondary)
                Button("Try again") { Task { await store.refresh() } }
                    .buttonStyle(SecondaryButtonStyle())
                    .frame(maxWidth: 200)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .accessibilityIdentifier("threads.error")
        default:
            if store.inbox.threads.isEmpty {
                Text("No messages yet.")
                    .font(.body)
                    .foregroundStyle(Theme.secondary)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .accessibilityIdentifier("threads.empty")
            } else {
                List(store.inbox.threads) { thread in
                    NavigationLink(value: Destination.thread(clientId: thread.clientId)) {
                        ThreadRow(thread: thread, day: MessageTime.day(thread.lastAt, in: store.calendar))
                    }
                    // On the link, the one element VoiceOver and UI tests reach.
                    .accessibilityValue(thread.unread > 0 ? "Unread" : "")
                    .accessibilityIdentifier("threads.row.\(thread.clientId)")
                }
                .listStyle(.plain)
                .refreshable { await store.refresh() }
            }
        }
    }
}

private struct ThreadRow: View {
    let thread: OwnerThreadSummary
    let day: String

    private var unread: Bool { thread.unread > 0 }

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Circle()
                .fill(unread ? Theme.accent : Color.clear)
                .frame(width: 10, height: 10)
                .padding(.top, 6)
            VStack(alignment: .leading, spacing: 4) {
                HStack {
                    Text(thread.clientName)
                        .font(.body.weight(unread ? .semibold : .regular))
                        .foregroundStyle(Theme.ink)
                    Spacer()
                    Text(day).font(.caption).foregroundStyle(Theme.secondary)
                }
                preview
                    .font(.subheadline)
                    .foregroundStyle(Theme.secondary)
                    .lineLimit(2)
                    .accessibilityLabel(thread.preview.spoken)
                if !thread.canReply {
                    Text("No longer a client · read-only")
                        .font(.caption)
                        .foregroundStyle(Theme.faint)
                }
            }
        }
        .padding(.vertical, 4)
    }

    /// A notice reads as the thread's system lines do (SystemLine): a bell
    /// and italics, so it never looks like something Yoyo typed (#161).
    @ViewBuilder
    private var preview: some View {
        switch thread.preview {
        case .notice(let line):
            Label {
                Text(line).italic()
            } icon: {
                Image(systemName: "bell")
            }
            .accessibilityIdentifier("threads.notice.\(thread.clientId)")
        case .mine, .theirs:
            Text(thread.preview.text)
        }
    }
}

private struct RowPlaceholder: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            RoundedRectangle(cornerRadius: 4).fill(Theme.border).frame(width: 120, height: 14)
            RoundedRectangle(cornerRadius: 4).fill(Theme.border).frame(height: 12)
        }
        .padding(.vertical, 6)
        .redacted(reason: .placeholder)
    }
}
