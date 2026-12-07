import SwiftUI

/// Settings › Days off (S9.8): the days closed from today on (the next 92
/// days, one calendar read) and Close days…. A day opens the Calendar's day
/// detail, where it can be reopened, so closing and reopening work the same
/// way from both places (ADR 0083). "Today" is the server's, so the dev
/// clock and this list agree.
struct DaysOffView: View {
    @Environment(AppState.self) private var appState
    @State private var today: String?
    @State private var closed: [OwnerDay]?
    @State private var problem: String?
    @State private var notice: String?
    @State private var closing = false

    var body: some View {
        List {
            if let problem {
                Section {
                    OwnerErrorBanner(message: problem) { Task { await reload() } }
                        .listRowInsets(EdgeInsets())
                }
            }
            if let closed {
                Section {
                    if closed.isEmpty {
                        Text("No days off coming up.")
                            .foregroundStyle(Theme.secondary)
                            .accessibilityIdentifier("daysOff.empty")
                    }
                    ForEach(closed) { day in
                        NavigationLink(value: Destination.day(date: day.date)) {
                            LabeledContent(OwnerFormat.date(day.date) + (day.date == today ? " · Today" : "")) {
                                if let note = day.closedNote { Text(note).lineLimit(1) }
                            }
                        }
                        .accessibilityLabel([OwnerFormat.spokenDate(day.date), "closed", day.closedNote].compactMap { $0 }.joined(separator: ", "))
                        .accessibilityIdentifier("daysOff.\(day.date)")
                    }
                } header: {
                    Text("Closed")
                } footer: {
                    if let notice {
                        Text(notice).accessibilityIdentifier("daysOff.notice")
                    } else {
                        Text("Tap a day to reopen it.")
                    }
                }
            } else if problem == nil {
                Section { ProgressView().frame(maxWidth: .infinity) }
            }
        }
        .navigationTitle("Days off")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button("Close days…") { closing = true }
                    .disabled(today == nil)
                    .accessibilityIdentifier("daysOff.close")
            }
        }
        .refreshable { await reload() }
        // Every appearance: back from a day she reopened, it's gone here.
        .onAppear { Task { await reload() } }
        .sheet(isPresented: $closing) {
            if let today {
                CloseRangeSheet(from: today, pickStart: true) { message in
                    notice = message
                    Task { await reload() }
                }
            }
        }
    }

    private func reload() async {
        do {
            let serverToday = try await appState.api.ownerToday().date
            let days = try await appState.api.ownerCalendar(from: serverToday, to: StudioDates.adding(days: 91, to: serverToday))
            today = serverToday
            closed = days.filter(\.closed)
            problem = nil
        } catch is CancellationError {
            return
        } catch {
            problem = SettingsError.message(for: error)
        }
    }
}
