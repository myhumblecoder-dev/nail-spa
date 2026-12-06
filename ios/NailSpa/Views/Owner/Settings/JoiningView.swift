import SwiftUI

/// Settings › Joining (S9.8): the secret phrase a join request must carry
/// (ADR 0003) and how long an invite link works (`inviteTtlDays`, 1–30).
/// The phrase is owner-only: it shows here and nowhere else.
struct JoiningView: View {
    var body: some View {
        SettingsEditor(title: "Joining", saveID: "joining.save") { draft, _, problem in
            Section {
                TextField("Secret phrase", text: draft.secretPhrase)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .accessibilityIdentifier("joining.phrase")
            } header: {
                Text("Secret phrase")
            } footer: {
                if let problem {
                    SettingsProblem(text: problem)
                } else {
                    Text("Someone asking to join types this. A request with any other phrase never reaches you.")
                }
            }

            Section {
                Stepper(value: draft.inviteTtlDays, in: 1...30) {
                    LabeledContent("Links work for", value: draft.wrappedValue.inviteTtlDays == 1 ? "1 day" : "\(draft.wrappedValue.inviteTtlDays) days")
                }
                .accessibilityIdentifier("joining.inviteTtl")
            } header: {
                Text("Invite expiry")
            } footer: {
                Text("For links made from now on. Links already sent keep their own expiry.")
            }
        }
    }
}
