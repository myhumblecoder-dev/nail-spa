import SwiftUI

/// Settings › Home (S9.8): the studio address and arrival notes. This is
/// the one screen in the app that shows them to Yoyo (ADR 0110); a client
/// sees them only behind Show address, in its window.
///
/// Shown only while the app is in front: the app switcher's snapshot is
/// taken as it leaves and saved to disk (as ShowAddressView). The loaded
/// row, and anything typed, go on background (`SettingsEditor`).
struct HomeView: View {
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        SettingsEditor(title: "Address & arrival notes", saveID: "home.save") { draft, _, problem in
            if scenePhase == .active {
                Section {
                    TextField("Street, town", text: draft.address, axis: .vertical)
                        .lineLimit(2...4)
                        // No suggestions: the keyboard would learn Yoyo's address.
                        .autocorrectionDisabled()
                        .textContentType(.none)
                        .accessibilityIdentifier("home.address")
                } header: {
                    Text("Address")
                } footer: {
                    if let problem {
                        SettingsProblem(text: problem)
                    } else {
                        Text("A client sees it only behind Show address, from 5pm the day before their visit to the end of that day. Never in a notification or a calendar entry.")
                    }
                }

                Section {
                    TextField("Side door, parking…", text: draft.addressNote, axis: .vertical)
                        .lineLimit(2...6)
                        .autocorrectionDisabled()
                        .accessibilityIdentifier("home.note")
                } header: {
                    Text("Arrival notes")
                } footer: {
                    Text("Shown with the address.")
                }
            }
        }
    }
}
