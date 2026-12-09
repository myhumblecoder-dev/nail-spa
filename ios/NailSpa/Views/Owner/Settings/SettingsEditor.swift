import SwiftUI

/// The frame of every Settings screen that edits the settings row (Hours &
/// rules, Joining, Venmo, Home, Studio terms): load, a draft of Yoyo's
/// edits, Save in the toolbar, and the server's refusal shown under the
/// field (`fields` gets it to place). Save sends only what changed
/// (`SettingsDraft.patch`).
///
/// The draft goes when the store is cleared (background, sign-out): it may
/// hold a half-typed address, which lives in memory only while the app is
/// in front (ADR 0110). Coming back loads afresh.
struct SettingsEditor<Fields: View>: View {
    let title: String
    /// The Save button's accessibility identifier, e.g. "hours.save".
    let saveID: String
    /// Asked before saving: a confirmation to show (the terms' "re-ask
    /// everyone"), or nil to save at once.
    var confirmation: ((OwnerSettingsPatch) -> SettingsConfirmation?)? = nil
    /// Runs after a save the server accepted, with what was sent.
    var saved: ((OwnerSettingsPatch) async -> Void)? = nil
    @ViewBuilder let fields: (Binding<SettingsDraft>, OwnerSettings, String?) -> Fields

    @Environment(AppState.self) private var appState
    @Environment(\.scenePhase) private var scenePhase
    @State private var draft: SettingsDraft?
    @State private var problem: String?
    @State private var notice: String?
    @State private var saving = false
    @State private var asking: SettingsConfirmation?

    private var store: OwnerSettingsStore { appState.ownerSettings }

    var body: some View {
        Form {
            if let settings = store.settings, let binding = Binding($draft) {
                // At the top, where Save is: a long form keeps no row below
                // the fold, so a notice there would go unseen.
                if let notice {
                    Section {
                        Label(notice, systemImage: "checkmark.circle")
                            .foregroundStyle(Theme.secondary)
                            .accessibilityIdentifier("settings.saved")
                    }
                }
                fields(binding, settings, problem)
            } else if let loadProblem = store.problem {
                Section {
                    OwnerErrorBanner(message: loadProblem) { Task { await store.load() } }
                        .listRowInsets(EdgeInsets())
                }
            } else {
                Section { ProgressView().frame(maxWidth: .infinity) }
            }
        }
        .scrollDismissesKeyboard(.interactively)
        // Home's address and notes and Legal's terms are multi-line: return
        // is a new line there. One Done for every editor screen, so they match.
        .keyboardDoneButton()
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                Button(saving ? "Saving…" : "Save") { requestSave() }
                    .disabled(!canSave)
                    .accessibilityIdentifier(saveID)
            }
        }
        .task { if store.settings == nil { await store.load() } }
        .onChange(of: store.settings, initial: true) { _, settings in
            // A fresh load (or the server's answer to a save) starts a new
            // draft; a clear drops it with whatever was typed.
            guard let settings else { draft = nil; return }
            if draft == nil { draft = SettingsDraft(settings) }
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active, store.settings == nil { Task { await store.load() } }
        }
        // "Saved." goes at the next edit; the draft reset by a save leaves it.
        .onChange(of: draft) { if patch?.isEmpty == false { notice = nil } }
        .alert(asking?.title ?? "", isPresented: Binding(get: { asking != nil }, set: { if !$0 { asking = nil } }), presenting: asking) { ask in
            Button(ask.confirm) { Task { await save() } }
                .accessibilityIdentifier("settings.confirm")
            Button("Cancel", role: .cancel) {}
        } message: { ask in
            Text(ask.message)
        }
    }

    private var patch: OwnerSettingsPatch? {
        guard let settings = store.settings, let draft else { return nil }
        return draft.patch(against: settings)
    }

    private var canSave: Bool {
        guard let patch, !saving else { return false }
        if patch.studioTerms != nil, draft?.canSaveTerms == false { return false }
        return !patch.isEmpty
    }

    private func requestSave() {
        guard let patch else { return }
        if let ask = confirmation?(patch) {
            asking = ask
        } else {
            Task { await save() }
        }
    }

    private func save() async {
        guard let draft, let patch else { return }
        saving = true
        defer { saving = false }
        do {
            try await store.save(draft)
            problem = nil
            if let settings = store.settings { self.draft = SettingsDraft(settings) }
            notice = "Saved."
            await saved?(patch)
        } catch {
            problem = SettingsError.message(for: error)
        }
    }
}

/// A question before saving (the studio terms' "re-ask everyone").
struct SettingsConfirmation: Equatable {
    let title: String
    let message: String
    let confirm: String
}

/// The server's refusal, under the field it is about (ux-design §5).
struct SettingsProblem: View {
    let text: String?

    var body: some View {
        if let text {
            Text(text)
                .foregroundStyle(Theme.danger)
                .accessibilityIdentifier("settings.problem")
        }
    }
}
