import SwiftUI

/// Client detail (ux-design §3.4): header with the level and member since,
/// the "Booking paused" row with Clear, next visit, private notes, invited by
/// and the people they invited, history, Message, and Remove client at the
/// bottom. No phone (ADR 0110): Yoyo reaches a client by message only.
/// Everything shown is the server's; a removed client is read-only history
/// with her notes kept (ux-design §4.7).
struct ClientDetailView: View {
    let id: String

    @Environment(AppState.self) private var appState
    @Environment(Router.self) private var router
    @Environment(\.dismiss) private var dismiss

    private enum Load {
        case loading
        case loaded(ClientDetail)
        case failed(String)
    }

    @State private var load: Load = .loading
    @State private var studio: Studio?
    @State private var problem: String?
    @State private var clearing = false
    @State private var removing = false
    @State private var removed = false
    @State private var editingNote: NotesSection.Editing?

    private var destination: Destination { .client(id: id) }
    private var calendar: StudioCalendar { StudioCalendar(timeZone: studio?.timezone ?? StudioCalendar.defaultZone) }

    var body: some View {
        List {
            switch load {
            case .loading:
                Section {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("Kara Lee").font(.title2)
                        Text("Friend · Member since May 2026")
                    }
                    .redacted(reason: .placeholder)
                    .accessibilityLabel("Loading")
                }
            case .failed(let message):
                Section {
                    OwnerErrorBanner(message: message) { Task { await reload() } }
                }
            case .loaded(let client):
                sections(client)
            }
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
        .background(Theme.bg)
        .navigationTitle(loadedName ?? "Client")
        .navigationBarTitleDisplayMode(.inline)
        .refreshable { await reload() }
        .task { await reload() }
        .sheet(item: $editingNote) { editing in
            NoteEditor(editing: editing, clientId: id) { await reload() }
        }
        .sheet(isPresented: $removing, onDismiss: {
            // Back to wherever she came from once the sheet is gone (popping
            // while it animates away is unreliable); the list reloads and
            // shows them under Removed.
            if removed { dismiss() }
        }) {
            if case .loaded(let client) = load {
                RemoveClientSheet(copy: RemoveSheetCopy(client: client, ownerId: appState.me?.id)) {
                    try await appState.api.removeClient(id)
                } onRemoved: {
                    removed = true
                    removing = false
                }
            }
        }
    }

    private var loadedName: String? {
        if case .loaded(let client) = load { return client.summary.name }
        return nil
    }

    // MARK: - Sections

    @ViewBuilder
    private func sections(_ client: ClientDetail) -> some View {
        let summary = client.summary
        let active = summary.status == .active

        Section {
            VStack(alignment: .leading, spacing: 4) {
                Text(summary.name)
                    .font(.title2.weight(.semibold))
                    .foregroundStyle(Theme.ink)
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityIdentifier("client.name")
                if let level = ClientLevelLabel.label(client) {
                    Text(level)
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(Theme.accentInk)
                        .accessibilityIdentifier("client.level")
                }
                if let since = ClientRowText.memberSince(summary.memberSince, in: calendar) {
                    Text(since)
                        .font(.subheadline)
                        .foregroundStyle(Theme.secondary)
                        .accessibilityIdentifier("client.memberSince")
                }
                if summary.status == .removed {
                    Text("Removed\(summary.removedAt.map { " \(MessageTime.day($0, in: calendar))" } ?? "")")
                        .font(.subheadline)
                        .foregroundStyle(Theme.secondary)
                        .accessibilityIdentifier("client.removed")
                }
            }
            .padding(.vertical, 4)
        }

        if let problem {
            Section {
                Text(problem)
                    .font(.footnote)
                    .foregroundStyle(Theme.danger)
                    .accessibilityIdentifier("client.problem")
            }
        }

        // ux §3.4: shown only while paused, with the one way out.
        if summary.bookingPaused && active {
            Section {
                HStack {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Booking paused")
                            .font(.body.weight(.semibold))
                            .foregroundStyle(Theme.ink)
                        Text(ClientRowText.noShows(summary.noShowCount))
                            .font(.subheadline)
                            .foregroundStyle(Theme.secondary)
                    }
                    .accessibilityElement(children: .combine)
                    .accessibilityIdentifier("client.paused")
                    Spacer()
                    Button("Clear") { Task { await clearPause() } }
                        .buttonStyle(.bordered)
                        .disabled(clearing)
                        .accessibilityLabel("Clear the pause")
                        .accessibilityIdentifier("client.clearPause")
                }
            } footer: {
                Text("Clearing lets them book again and starts their no-show count from zero.")
            }
        }

        Section("Next visit") {
            if let next = summary.nextVisit {
                Text("\(OwnerFormat.date(next.date)) · \(OwnerFormat.time(next.startMinute)) · \(next.serviceName)")
                    .accessibilityLabel("\(OwnerFormat.spokenDate(next.date)) at \(OwnerFormat.spokenTime(next.startMinute)), \(next.serviceName)")
                    .accessibilityIdentifier("client.nextVisit")
            } else {
                Text("No visit booked.")
                    .foregroundStyle(Theme.secondary)
                    .accessibilityIdentifier("client.nextVisit")
            }
        }

        NotesSection(clientId: id, notes: client.notes, calendar: calendar, changed: { await reload() }, editing: $editingNote)

        if client.invitedBy != nil || !client.invitees.isEmpty {
            Section(summary.joinedVia == .request ? "Confirmed by" : "Invited by") {
                if let by = client.invitedBy {
                    personRow(id: by.id, name: by.name, tappable: isClient(by))
                        .accessibilityIdentifier("client.invitedBy")
                } else {
                    Text("Nobody").foregroundStyle(Theme.secondary)
                }
            }
            if !client.invitees.isEmpty {
                Section("People they invited") {
                    ForEach(client.invitees) { person in
                        personRow(
                            id: person.id,
                            name: person.status == .removed ? "\(person.name) (removed)" : person.name,
                            // A deleted account has no detail to open.
                            tappable: person.status == .active || person.status == .removed
                        )
                        .accessibilityIdentifier("client.invitee.\(person.id)")
                    }
                }
            }
        }

        Section {
            if client.history.isEmpty {
                Text("No visits yet.").foregroundStyle(Theme.secondary)
            } else {
                ForEach(client.history) { visit in
                    Text(ClientRowText.history(visit))
                        .font(.subheadline)
                        .foregroundStyle(Theme.ink)
                        .accessibilityIdentifier("client.visit.\(visit.id)")
                }
            }
        } header: {
            Text("History")
        } footer: {
            if summary.noShowCount > 0 { Text(ClientRowText.noShows(summary.noShowCount)) }
        }

        if active {
            Section {
                // Messages are built (S10.3): the client's thread, on this stack.
                NavigationLink(value: Destination.thread(clientId: id)) {
                    Label("Message \(ClientRowText.firstName(summary.name))", systemImage: "bubble.left")
                }
                .accessibilityIdentifier("client.message")
            }
            Section {
                Button("Remove client", role: .destructive) { removing = true }
                    .frame(maxWidth: .infinity)
                    .accessibilityIdentifier("client.remove")
            }
        }
    }

    @ViewBuilder
    private func personRow(id: String, name: String, tappable: Bool) -> some View {
        if tappable {
            NavigationLink(name, value: Destination.client(id: id))
        } else {
            Text(name).foregroundStyle(Theme.ink)
        }
    }

    /// Yoyo herself (every level-1 friend's inviter) and a deleted account
    /// have no Client detail to open.
    private func isClient(_ person: ClientRef) -> Bool {
        person.id != appState.me?.id && person.name != FormerClient.name
    }

    // MARK: - Loading and actions

    private func reload() async {
        if studio == nil { studio = try? await appState.api.studio() }
        do {
            load = .loaded(try await appState.api.ownerClient(id))
        } catch is CancellationError {
            return
        } catch let error as URLError where error.code == .cancelled {
            return
        } catch {
            // Gone (deleted meanwhile, or a stale link): back with the banner.
            if router.detailFetchFailed(error, for: destination) { return }
            if case .loaded = load { problem = OwnerError.message(for: error) } else { load = .failed(OwnerError.message(for: error)) }
        }
    }

    private func clearPause() async {
        guard !clearing else { return }
        clearing = true
        defer { clearing = false }
        do {
            try await appState.api.clearPause(id)
            problem = nil
        } catch {
            problem = OwnerError.message(for: error)
        }
        await reload()
    }
}
