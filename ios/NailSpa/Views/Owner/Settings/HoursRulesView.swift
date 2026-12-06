import SwiftUI

/// Settings › Hours & rules (S9.8): opening and closing, the start-time
/// step, how far ahead clients book, visits at once and the no-show limit.
/// The server checks the edit (ADR 0085: quarter hours, opening before
/// closing, the day fits the longest active service) and its words show
/// under the hours.
struct HoursRulesView: View {
    var body: some View {
        SettingsEditor(title: "Hours & rules", saveID: "hours.save") { draft, _, problem in
            Section {
                timePicker("Opens", selection: draft.dayStartMinute, options: SettingsForm.openingMinutes, id: "hours.open")
                timePicker("Closes", selection: draft.dayEndMinute, options: SettingsForm.closingMinutes, id: "hours.close")
            } header: {
                Text("Hours")
            } footer: {
                if let problem {
                    SettingsProblem(text: problem)
                } else {
                    // ADR 0085: an edit never moves or cancels a visit.
                    Text("Visits already booked stay as they are.")
                }
            }

            Section {
                Picker("Start times every", selection: draft.slotStepMinutes) {
                    ForEach([15, 30, 60], id: \.self) { Text("\($0) min").tag($0) }
                }
                .pickerStyle(.segmented)
                .accessibilityIdentifier("hours.step")
            } header: {
                Text("Start times every")
            }

            Section("Booking") {
                Stepper(value: draft.bookingWindowDays, in: 1...90) {
                    LabeledContent("Book up to", value: plural(draft.wrappedValue.bookingWindowDays, "day") + " ahead")
                }
                .accessibilityIdentifier("hours.window")
                Stepper(value: draft.maxUpcoming, in: 1...3) {
                    LabeledContent("Visits booked at once", value: "\(draft.wrappedValue.maxUpcoming)")
                }
                .accessibilityIdentifier("hours.maxUpcoming")
                Stepper(value: draft.noShowLimit, in: 1...5) {
                    LabeledContent("No-shows before booking pauses", value: "\(draft.wrappedValue.noShowLimit)")
                }
                .accessibilityIdentifier("hours.noShowLimit")
            }
        }
    }

    /// A wheel of quarter hours, labelled as clients see them ("10:00am").
    private func timePicker(_ title: String, selection: Binding<Int>, options: [Int], id: String) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(title).foregroundStyle(Theme.ink)
            Picker(title, selection: selection) {
                ForEach(options, id: \.self) { Text(SettingsForm.timeLabel($0)).tag($0) }
            }
            .pickerStyle(.wheel)
            .frame(height: 120)
            .accessibilityIdentifier(id)
        }
    }

    private func plural(_ n: Int, _ word: String) -> String { n == 1 ? "1 \(word)" : "\(n) \(word)s" }
}
