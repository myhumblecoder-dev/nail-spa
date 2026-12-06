import SwiftUI

/// One day of the owner calendar: its visit with the actions it allows, and
/// closing or reopening the day (or a range from it).
struct DayDetailView: View {
    @Environment(AppState.self) private var appState
    let date: String

    @State private var today: String?
    @State private var day: OwnerDay?
    @State private var problem: String?
    @State private var notice: String?
    @State private var busy = false
    @State private var closingRange = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                if let problem, day == nil {
                    OwnerErrorBanner(message: problem) { Task { await reload() } }
                } else if let day, let today {
                    content(day, today: today)
                } else {
                    OwnerNoteCard(text: "Kara Lee · 10:30am · Gel manicure · $45", detail: "Booked")
                        .redacted(reason: .placeholder)
                        .accessibilityLabel("Loading")
                }
            }
            .padding(Theme.gutter)
        }
        .background(Theme.bg.ignoresSafeArea())
        .navigationTitle(OwnerFormat.date(date))
        .navigationBarTitleDisplayMode(.inline)
        .refreshable { await reload() }
        .task { await reload() }
        .sheet(isPresented: $closingRange) {
            CloseRangeSheet(from: date) { message in
                notice = message
                Task { await reload() }
            }
        }
    }

    @ViewBuilder
    private func content(_ day: OwnerDay, today: String) -> some View {
        Text(OwnerFormat.spokenDate(date) + (date == today ? " · Today" : ""))
            .font(.headline)
            .foregroundStyle(Theme.secondary)

        OwnerSection(title: "Booking") {
            if let booking = day.booking {
                OwnerBookingCard(booking: booking, today: today) { _ in Task { await reload() } }
            } else {
                OwnerNoteCard(text: "No one booked.")
            }
        }

        OwnerSection(title: "Day") {
            if day.closed {
                OwnerNoteCard(text: "Closed", detail: day.closedNote)
                    .accessibilityIdentifier("day.closed")
            } else {
                OwnerNoteCard(text: "Open")
            }
            closing(day, today: today)
            if let notice {
                Text(notice)
                    .font(.footnote)
                    .foregroundStyle(Theme.secondary)
                    .accessibilityIdentifier("day.notice")
            }
            if let problem {
                Text(problem)
                    .font(.footnote)
                    .foregroundStyle(Theme.danger)
                    .accessibilityIdentifier("day.problem")
            }
        }
    }

    @ViewBuilder
    private func closing(_ day: OwnerDay, today: String) -> some View {
        switch OwnerDayState.closing(day, today: today) {
        case .canClose:
            Button("Close day") { Task { await close() } }
                .buttonStyle(PrimaryButtonStyle())
                .disabled(busy)
                .accessibilityIdentifier("day.close")
            Button("Close several days…") { closingRange = true }
                .buttonStyle(SecondaryButtonStyle())
                .disabled(busy)
                .accessibilityIdentifier("day.closeRange")
        case .canReopen:
            Button("Reopen") { Task { await reopen() } }
                .buttonStyle(SecondaryButtonStyle())
                .disabled(busy)
                .accessibilityIdentifier("day.reopen")
        case .blocked(let why):
            Text(why)
                .font(.footnote)
                .foregroundStyle(Theme.secondary)
                .accessibilityIdentifier("day.blocked")
        case .none:
            EmptyView()
        }
    }

    private func close() async {
        await write { try await appState.api.closeDay(date) }
    }

    private func reopen() async {
        await write { try await appState.api.reopenDay(date) }
    }

    private func write(_ call: () async throws -> Void) async {
        busy = true
        defer { busy = false }
        notice = nil
        do {
            try await call()
            problem = nil
        } catch {
            problem = OwnerError.message(for: error)
        }
        await reload(keepProblem: true)
    }

    private func reload(keepProblem: Bool = false) async {
        do {
            // The server's today, so the dev clock and the actions agree.
            async let serverToday = appState.api.ownerToday()
            async let days = appState.api.ownerCalendar(from: date, to: date)
            let (t, d) = try await (serverToday, days)
            today = t.date
            day = d.first
            if !keepProblem { problem = nil }
        } catch is CancellationError {
            return
        } catch {
            problem = OwnerError.message(for: error)
        }
    }
}

/// Close a run of days. From a Calendar day it starts on that day; from
/// Settings › Days off (`pickStart`) Yoyo picks the first day too, from
/// `from` on. One PUT per day, stopping at the first day a client holds
/// (`RangeCloser`), and saying where it stopped. Days already closed are
/// left alone, so their notes survive.
struct CloseRangeSheet: View {
    @Environment(AppState.self) private var appState
    @Environment(\.dismiss) private var dismiss
    let from: String
    var pickStart = false
    let done: (String) -> Void

    @State private var start: Date = .now
    @State private var through: Date = .now
    @State private var running = false

    /// 92 days from `day`: the most one calendar read returns, plenty for a
    /// holiday. In the phone's zone, as the picker shows days (`PickerDates`).
    private func range(from day: String) -> ClosedRange<Date> {
        let first = PickerDates.date(for: day) ?? .now
        let last = PickerDates.date(for: StudioDates.adding(days: 91, to: day)) ?? first
        return first...last
    }

    private var firstDay: String { pickStart ? PickerDates.string(from: start) : from }
    private var bounds: ClosedRange<Date> { range(from: firstDay) }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    if pickStart {
                        DatePicker("From", selection: $start, in: range(from: from), displayedComponents: .date)
                            .accessibilityIdentifier("range.from")
                    } else {
                        LabeledContent("From", value: OwnerFormat.date(from))
                    }
                    DatePicker("Through", selection: $through, in: bounds, displayedComponents: .date)
                        .datePickerStyle(.graphical)
                        .accessibilityIdentifier("range.through")
                } footer: {
                    Text("A day someone has booked stays open: cancel their visit first. Days already closed keep their notes.")
                }
            }
            .navigationTitle("Close several days")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Close days") { Task { await run() } }
                        .disabled(running)
                        .accessibilityIdentifier("range.confirm")
                }
            }
            .onAppear {
                start = range(from: from).lowerBound
                through = bounds.lowerBound
            }
            // A later first day pulls "through" along, so the range is never backwards.
            .onChange(of: start) {
                if !bounds.contains(through) { through = bounds.lowerBound }
            }
        }
        .presentationDetents([.large])
    }

    private func run() async {
        running = true
        defer { running = false }
        let first = firstDay
        let last = PickerDates.string(from: through)
        let dates = StudioDates.dates(from: first, through: last)
        let alreadyClosed: Set<String>
        do {
            let days = try await appState.api.ownerCalendar(from: first, to: last)
            alreadyClosed = Set(days.filter(\.closed).map(\.date))
        } catch {
            // Without knowing which days are off, a PUT could wipe a note: close nothing.
            done(OwnerError.message(for: error))
            dismiss()
            return
        }
        let result = await RangeCloser.close(dates: dates, alreadyClosed: alreadyClosed) { try await appState.api.closeDay($0) }
        done(result.message)
        dismiss()
    }
}
