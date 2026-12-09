import SwiftUI

/// People › Requests (ux-design §4.6, §5): cards ready for Yoyo, those still
/// waiting on the people named (which she may decide early, ADR 0119), and
/// her decisions of the last 30 days. Lists come in the server's order.
struct RequestsListView: View {
    @Environment(Router.self) private var router
    @Environment(RequestsStore.self) private var store

    var body: some View {
        @Bindable var router = router
        VStack(spacing: 0) {
            Picker("Requests", selection: $router.requestsFilter) {
                ForEach(RequestFilter.allCases, id: \.self) { filter in
                    Text(filter.title).tag(filter)
                }
            }
            .pickerStyle(.segmented)
            .padding(.horizontal, Theme.gutter)
            .padding(.bottom, 8)
            .accessibilityIdentifier("requests.filter")

            content(router.requestsFilter)
        }
        // Also on coming back from a card, which may have changed the lists.
        .onAppear { Task { await refreshShown() } }
        .onChange(of: router.requestsFilter) { Task { await refreshShown() } }
    }

    private func refreshShown() async {
        await store.refresh(router.requestsFilter)
    }

    @ViewBuilder
    private func content(_ filter: RequestFilter) -> some View {
        let rows = store.list(filter)
        switch store.load(filter) {
        case .loading where rows.isEmpty:
            List(0..<3, id: \.self) { _ in
                RequestRowView(name: "Jamie Ortiz", detail: "1 of 2 confirmed", when: "Mon 30 Nov")
                    .redacted(reason: .placeholder)
            }
            .listStyle(.plain)
            .accessibilityLabel("Loading")
            .accessibilityIdentifier("requests.loading")
        case .failed(let message) where rows.isEmpty:
            OwnerErrorBanner(message: message) { Task { await refreshShown() } }
                .padding(Theme.gutter)
                .frame(maxHeight: .infinity, alignment: .top)
        default:
            if rows.isEmpty {
                Text(filter.emptyText)
                    .font(.body)
                    .foregroundStyle(Theme.secondary)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .accessibilityIdentifier("requests.empty")
            } else {
                List(rows) { request in
                    NavigationLink(value: destination(for: request, in: filter)) {
                        RequestRowView(
                            name: request.name,
                            detail: RequestCard.counts(request),
                            when: when(request, in: filter)
                        )
                    }
                    .accessibilityIdentifier("requests.row.\(request.id)")
                }
                .listStyle(.plain)
                .refreshable { await refreshShown() }
            }
        }
    }

    /// The Decided list opens a card read-only; the others open it to decide.
    private func destination(for request: OwnerRequestSummary, in filter: RequestFilter) -> Destination {
        filter == .decided ? .decidedRequest(id: request.id) : .request(id: request.id)
    }

    private func when(_ request: OwnerRequestSummary, in filter: RequestFilter) -> String {
        let day = { (iso: String?) in iso.map { MessageTime.day($0, in: store.calendar) } ?? "" }
        switch filter {
        case .ready: return "Asked \(day(request.createdAt))"
        case .confirming: return "Answers due \(day(request.deadlineAt))"
        case .decided: return "\(request.status.label) · \(day(request.decidedAt))"
        }
    }
}

private struct RequestRowView: View {
    let name: String
    let detail: String
    let when: String

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(name)
                .font(.body.weight(.semibold))
                .foregroundStyle(Theme.ink)
            Text(detail)
                .font(.subheadline)
                .foregroundStyle(Theme.secondary)
            Text(when)
                .font(.caption)
                .foregroundStyle(Theme.secondary)
        }
        .padding(.vertical, 4)
        .accessibilityElement(children: .combine)
    }
}
