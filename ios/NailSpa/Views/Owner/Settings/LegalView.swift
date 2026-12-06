import SwiftUI

/// Settings › Legal › Studio terms (S9.8). New text bumps the version on
/// the server, which sends every member, Yoyo too, back to the terms screen
/// (ADR 0034, 0085). So the screen says so up front, asks again before
/// saving, and afterwards reloads `/me`: Yoyo meets the new terms at once,
/// as everyone else will at their next launch.
struct LegalView: View {
    @Environment(AppState.self) private var appState

    static let warning = "Saving new terms asks everyone, you included, to read and accept them again before they can use the app."

    var body: some View {
        SettingsEditor(
            title: "Studio terms",
            saveID: "legal.save",
            confirmation: { patch in
                guard patch.reasksEveryone else { return nil }
                return SettingsConfirmation(
                    title: "Ask everyone to accept the new terms?",
                    message: Self.warning,
                    confirm: "Save and ask everyone"
                )
            },
            saved: { patch in
                if patch.reasksEveryone { await appState.refresh() }
            }
        ) { draft, settings, problem in
            Section {
                TextEditor(text: draft.studioTerms)
                    .frame(minHeight: 240)
                    .accessibilityIdentifier("legal.terms")
            } header: {
                Text("Studio terms · Version \(settings.termsVersion)")
                    .accessibilityIdentifier("legal.version")
            } footer: {
                VStack(alignment: .leading, spacing: 6) {
                    SettingsProblem(text: problem)
                    if !draft.wrappedValue.canSaveTerms {
                        Text("The terms can't be blank.").foregroundStyle(Theme.danger)
                    }
                    Text(Self.warning)
                        .accessibilityIdentifier("legal.warning")
                }
            }
        }
    }
}
