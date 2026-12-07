import SwiftUI

/// People › Clients (ux-design §3.4, §4.7, §5): search by name, sort by name
/// or last visit, and the removed clients in a collapsed section under the
/// rest. Searching and sorting are the server's (`?q=`, `?sort=`), and the
/// rows keep its order, ties included (#151). The demo account is never in
/// it: the server leaves it out.
struct ClientsListView: View {
    @Environment(AppState.self) private var appState

    private enum Load: Equatable {
        case loading
        case loaded(OwnerClientList)
        case failed(String)
    }

    @State private var load: Load = .loading
    @State private var query = ""
    @State private var sort: ClientSort = .name
    @State private var showRemoved = false

    var body: some View {
        List {
            Section {
                searchField
                Picker("Sort by", selection: $sort) {
                    ForEach(ClientSort.allCases, id: \.self) { Text($0.title).tag($0) }
                }
                .pickerStyle(.segmented)
                .accessibilityIdentifier("clients.sort")
            }
            content
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
        .scrollDismissesKeyboard(.interactively)
        .background(Theme.bg)
        .refreshable { await reload() }
        // A new search waits for typing to pause, so each keystroke isn't a
        // request; a new sort, or the first load, goes at once.
        .task(id: Key(query: query, sort: sort)) {
            if case .loaded = load, !query.isEmpty {
                try? await Task.sleep(for: .milliseconds(300))
                if Task.isCancelled { return }
            }
            await reload()
        }
        // Back from a detail that changed something (a removal, a cleared pause).
        .onAppear { if case .loaded = load { Task { await reload() } } }
    }

    private struct Key: Equatable {
        let query: String
        let sort: ClientSort
    }

    private var searchField: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass")
                .foregroundStyle(Theme.secondary)
                .accessibilityHidden(true)
            TextField("Search by name", text: $query)
                .textInputAutocapitalization(.words)
                .autocorrectionDisabled()
                .submitLabel(.search)
                .accessibilityIdentifier("clients.search")
        }
    }

    @ViewBuilder
    private var content: some View {
        switch load {
        case .loading:
            Section {
                ForEach(0..<3, id: \.self) { _ in
                    ClientRowView(name: "Kara Lee", detail: "Last visit Fri 27 Nov")
                        .redacted(reason: .placeholder)
                }
            }
            .accessibilityLabel("Loading")
        case .failed(let message):
            Section {
                OwnerErrorBanner(message: message) { Task { await reload() } }
            }
        case .loaded(let list):
            if list.clients.isEmpty && list.removed.isEmpty {
                Section {
                    Text(query.trimmingCharacters(in: .whitespaces).isEmpty
                         ? "No clients yet. Tap + to invite your first friend."
                         : "No clients match \u{201C}\(query)\u{201D}.")
                        .foregroundStyle(Theme.secondary)
                        .accessibilityIdentifier("clients.empty")
                }
            } else {
                if !list.clients.isEmpty {
                    Section {
                        ForEach(list.clients) { row($0) }
                    }
                }
                if !list.removed.isEmpty {
                    Section {
                        DisclosureGroup(isExpanded: $showRemoved) {
                            ForEach(list.removed) { row($0) }
                        } label: {
                            // On the label, not the group: there it would
                            // replace every row's own identifier.
                            Text("Removed (\(list.removed.count))")
                                .foregroundStyle(Theme.secondary)
                                .accessibilityIdentifier("clients.removed")
                        }
                    }
                }
            }
        }
    }

    private func row(_ client: OwnerClient) -> some View {
        NavigationLink(value: Destination.client(id: client.id)) {
            ClientRowView(name: client.name, detail: ClientRowText.detail(client))
        }
        .accessibilityIdentifier("clients.row.\(client.id)")
    }

    private func reload() async {
        do {
            load = .loaded(try await appState.api.ownerClients(query: query, sort: sort))
        } catch is CancellationError {
            return
        } catch let error as URLError where error.code == .cancelled {
            return
        } catch {
            // A failed refresh keeps the rows already on screen.
            if case .loaded = load { return }
            load = .failed(OwnerError.message(for: error))
        }
    }
}

private struct ClientRowView: View {
    let name: String
    let detail: String

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(name)
                .font(.body.weight(.semibold))
                .foregroundStyle(Theme.ink)
            Text(detail)
                .font(.subheadline)
                .foregroundStyle(Theme.secondary)
        }
        .padding(.vertical, 2)
        .accessibilityElement(children: .combine)
    }
}
