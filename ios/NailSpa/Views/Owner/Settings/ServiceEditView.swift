import SwiftUI

/// Add (nil) or edit one menu item (S9.8). The price is typed in dollars
/// and sent in cents; the length is in quarter hours. The server checks the
/// rest (an active service must fit between opening and closing, ADR 0085)
/// and its words show under the fields. Saving goes back to the menu.
struct ServiceEditView: View {
    let service: OwnerService?

    @Environment(AppState.self) private var appState
    @Environment(\.dismiss) private var dismiss
    @State private var draft: ServiceDraft
    @State private var problem: String?
    @State private var saving = false

    init(service: OwnerService?) {
        self.service = service
        _draft = State(initialValue: service.map(ServiceDraft.init) ?? ServiceDraft())
    }

    var body: some View {
        Form {
            Section {
                TextField("Name", text: $draft.name)
                    .textInputAutocapitalization(.sentences)
                    .accessibilityIdentifier("service.name")
                HStack(spacing: 2) {
                    Text("$").foregroundStyle(Theme.secondary).accessibilityHidden(true)
                    TextField("Price", text: $draft.priceText)
                        .keyboardType(.decimalPad)
                        .accessibilityLabel("Price in dollars")
                        .accessibilityIdentifier("service.price")
                }
                Stepper(value: $draft.durationMinutes, in: SettingsForm.durationRange, step: SettingsForm.durationStep) {
                    LabeledContent("Length", value: SettingsForm.durationLabel(draft.durationMinutes))
                }
                .accessibilityIdentifier("service.duration")
                Toggle("On the menu", isOn: $draft.active)
                    .accessibilityIdentifier("service.active")
            } footer: {
                VStack(alignment: .leading, spacing: 6) {
                    SettingsProblem(text: problem ?? localProblem)
                    if !draft.name.trimmingCharacters(in: .whitespaces).isEmpty, draft.priceCents != nil {
                        Text("Clients see: \(draft.summary)")
                            .accessibilityIdentifier("service.preview")
                    }
                    if service != nil {
                        Text("Visits already booked keep the name, length and price they were booked with.")
                    }
                }
            }
        }
        .scrollDismissesKeyboard(.interactively)
        // The price's number pad has no return key.
        .keyboardDoneButton()
        .navigationTitle(service == nil ? "New service" : "Edit service")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                Button(saving ? "Saving…" : "Save") { Task { await save() } }
                    .disabled(!canSave)
                    .accessibilityIdentifier("service.save")
            }
        }
    }

    /// Said on the phone only for what can't be sent at all: a price that
    /// doesn't read as money. Everything else is the server's to judge.
    private var localProblem: String? {
        let typed = !draft.priceText.trimmingCharacters(in: .whitespaces).isEmpty
        return typed && draft.priceCents == nil ? "Type the price in dollars, like 20 or 20.50." : nil
    }

    private var canSave: Bool {
        guard !saving else { return false }
        if let service {
            guard let patch = draft.patch(against: service) else { return false }
            return !patch.isEmpty
        }
        return draft.newService != nil
    }

    private func save() async {
        saving = true
        defer { saving = false }
        do {
            if let service {
                guard let patch = draft.patch(against: service), !patch.isEmpty else { return }
                _ = try await appState.api.updateService(service.id, patch)
            } else {
                guard let body = draft.newService else { return }
                _ = try await appState.api.addService(body)
            }
            problem = nil
            dismiss()
        } catch {
            problem = SettingsError.message(for: error)
        }
    }
}
