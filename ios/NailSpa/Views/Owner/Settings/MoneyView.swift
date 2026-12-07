import SwiftUI

/// Settings › Money › Venmo handle (S9.8). Clients' "Pay on Venmo" button
/// uses it (ADR 0008); blank clears it. The server checks the handle and
/// drops a typed "@".
struct MoneyView: View {
    var body: some View {
        SettingsEditor(title: "Venmo handle", saveID: "money.save") { draft, _, problem in
            Section {
                HStack(spacing: 2) {
                    Text("@").foregroundStyle(Theme.secondary).accessibilityHidden(true)
                    TextField("Venmo handle", text: draft.venmoHandle)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .textContentType(.username)
                        .accessibilityIdentifier("money.venmo")
                }
            } header: {
                Text("Venmo handle")
            } footer: {
                if let problem {
                    SettingsProblem(text: problem)
                } else {
                    Text("Clients' Pay on Venmo button uses this. Leave it blank to hide the button.")
                }
            }
        }
    }
}
