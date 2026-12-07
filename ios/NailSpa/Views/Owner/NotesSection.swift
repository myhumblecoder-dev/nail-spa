import SwiftUI

/// "Private notes — Only you can see this" on Client detail (ux-design §3.4):
/// add, edit and delete. Owner routes only; notes never reach a client or
/// the model (ADR 0010). Each change reloads the detail, so the list is
/// always the server's (newest first).
struct NotesSection: View {
    let clientId: String
    let notes: [OwnerNote]
    let calendar: StudioCalendar
    let changed: () async -> Void

    @Environment(AppState.self) private var appState

    /// nil: closed; `.new`: a new note; `.edit`: that note. Owned by Client
    /// detail, which presents the editor: a sheet on a List section is
    /// applied to each of its rows and never shows.
    @Binding var editing: Editing?

    enum Editing: Identifiable, Equatable {
        case new
        case edit(OwnerNote)

        var id: String {
            switch self {
            case .new: "new"
            case .edit(let note): note.id
            }
        }
    }

    var body: some View {
        Section {
            ForEach(Array(notes.enumerated()), id: \.element.id) { index, note in
                Button { editing = .edit(note) } label: {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(note.body)
                            .foregroundStyle(Theme.ink)
                            .multilineTextAlignment(.leading)
                        Text(MessageTime.day(note.updatedAt, in: calendar))
                            .font(.caption)
                            .foregroundStyle(Theme.secondary)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                .accessibilityIdentifier("note.\(index)")
                .swipeActions {
                    Button("Delete", role: .destructive) { Task { await delete(note) } }
                }
            }
            Button { editing = .new } label: {
                Label("Add a note", systemImage: "plus")
            }
            .accessibilityIdentifier("notes.add")
        } header: {
            VStack(alignment: .leading, spacing: 2) {
                Text("Private notes")
                Text("Only you can see this")
                    .textCase(nil)
                    .font(.caption)
                    .accessibilityIdentifier("notes.private")
            }
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("notes.header")
        }
    }

    private func delete(_ note: OwnerNote) async {
        try? await appState.api.deleteNote(note.id)
        await changed()
    }
}

/// One note, new or being edited, in its own sheet.
struct NoteEditor: View {
    let editing: NotesSection.Editing
    let clientId: String
    let saved: () async -> Void

    @Environment(AppState.self) private var appState
    @Environment(\.dismiss) private var dismiss
    @State private var text: String
    @State private var busy = false
    @State private var problem: String?
    @FocusState private var focused: Bool

    init(editing: NotesSection.Editing, clientId: String, saved: @escaping () async -> Void) {
        self.editing = editing
        self.clientId = clientId
        self.saved = saved
        if case .edit(let note) = editing { _text = State(initialValue: note.body) } else { _text = State(initialValue: "") }
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextEditor(text: $text)
                        .frame(minHeight: 140)
                        .focused($focused)
                        .accessibilityIdentifier("note.editor")
                } footer: {
                    Text("Only you can see this. Up to \(NoteDraft.maxLength) characters.")
                }
                if let problem {
                    Text(problem)
                        .foregroundStyle(Theme.danger)
                        .accessibilityIdentifier("note.problem")
                }
                if case .edit(let note) = editing {
                    Section {
                        Button("Delete note", role: .destructive) { Task { await delete(note) } }
                            .disabled(busy)
                            .accessibilityIdentifier("note.delete")
                    }
                }
            }
            .scrollDismissesKeyboard(.interactively)
            // Return is a new line in a note.
            .keyboardDoneButton()
            .navigationTitle(editing == .new ? "New note" : "Edit note")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                        .accessibilityIdentifier("note.cancel")
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") { Task { await save() } }
                        .disabled(busy || NoteDraft.body(from: text) == nil)
                        .accessibilityIdentifier("note.save")
                }
            }
            // After the sheet has slid up, not at once: focus taken while it
            // is still presenting raises the keyboard before the keyboard
            // toolbar is in place, and Done never shows (#196).
            .task {
                try? await Task.sleep(for: .milliseconds(400))
                focused = true
            }
        }
    }

    private func save() async {
        guard let body = NoteDraft.body(from: text), !busy else { return }
        busy = true
        defer { busy = false }
        do {
            switch editing {
            case .new: _ = try await appState.api.addNote(to: clientId, body: body)
            case .edit(let note): _ = try await appState.api.updateNote(note.id, body: body)
            }
            await saved()
            dismiss()
        } catch {
            problem = OwnerError.message(for: error)
        }
    }

    private func delete(_ note: OwnerNote) async {
        busy = true
        defer { busy = false }
        do {
            try await appState.api.deleteNote(note.id)
            await saved()
            dismiss()
        } catch {
            problem = OwnerError.message(for: error)
        }
    }
}
