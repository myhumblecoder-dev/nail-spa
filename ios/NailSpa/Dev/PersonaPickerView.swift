// The "Developer: sign in as…" list on the sign-in screen. Lives in
// NailSpa/Dev/ (not Views/Onboarding/) because Release does not compile this
// folder: the picker cannot reach a store build even by accident (ADR 0058).
#if DEBUG
import SwiftUI

struct PersonaPickerView: View {
    @Environment(AppState.self) private var appState
    @State private var personas: [DevPersona] = []
    @State private var problem: String?
    @State private var signingIn: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Developer: sign in as…")
                .font(.footnote.weight(.semibold))
                .foregroundStyle(Theme.secondary)
            if let problem {
                Text(problem)
                    .font(.footnote)
                    .foregroundStyle(Theme.secondary)
                Button("Try again") { Task { await load() } }
                    .font(.footnote)
            }
            ForEach(personas) { persona in
                Button {
                    Task { await signIn(persona.id) }
                } label: {
                    HStack {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(persona.name ?? persona.id)
                                .foregroundStyle(Theme.ink)
                            Text("\(persona.id) · \(persona.stage.rawValue)")
                                .font(.caption)
                                .foregroundStyle(Theme.secondary)
                        }
                        Spacer()
                        if signingIn == persona.id { ProgressView() }
                    }
                    .padding(.vertical, 10)
                    .padding(.horizontal, 12)
                    .background(Theme.card, in: RoundedRectangle(cornerRadius: Theme.controlRadius))
                    .overlay(RoundedRectangle(cornerRadius: Theme.controlRadius).stroke(Theme.border, lineWidth: 1))
                }
                .accessibilityIdentifier("persona.\(persona.id)")
                .disabled(signingIn != nil)
            }
        }
        .task { await load() }
    }

    private func load() async {
        do {
            personas = try await appState.api.devPersonas()
            problem = personas.isEmpty ? "No personas. Run pnpm db:seed." : nil
        } catch {
            problem = "Couldn't reach \(AppConfig.apiBaseURL.absoluteString). Is pnpm dev running?"
        }
    }

    private func signIn(_ id: String) async {
        signingIn = id
        if !(await appState.signIn(asPersona: id)) {
            problem = "Couldn't sign in as \(id)."
        }
        signingIn = nil
    }
}

/// Account → Developer → Sign out, to pick another persona.
struct DeveloperSection: View {
    @Environment(AppState.self) private var appState

    var body: some View {
        Section("Developer") {
            LabeledContent("Server", value: AppConfig.apiBaseURL.absoluteString)
            Button("Sign out and pick a persona") { Task { await appState.signOut() } }
                .accessibilityIdentifier("developer.signOut")
        }
    }
}
#endif
