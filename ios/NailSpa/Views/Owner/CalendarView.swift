import SwiftUI

/// Owner Calendar (ux-design §3.4, §5): a month grid with the month's
/// bookings and days off listed underneath; a day opens `DayDetailView`.
/// At accessibility text sizes the grid gives way to a list of every day
/// (ux §7), since seven columns can't hold AX5 text.
struct CalendarView: View {
    @Environment(AppState.self) private var appState
    @Environment(\.dynamicTypeSize) private var typeSize

    /// "YYYY-MM" the grid shows; nil until the server's today is known.
    @State private var month: String?
    @State private var today: String?
    @State private var days: [String: OwnerDay] = [:]
    @State private var loading = true
    @State private var problem: String?
    /// Why no client can book any of these days (#197); nil when they can.
    @State private var menuIssue: MenuIssue?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                if let month {
                    header(month)
                    if let problem {
                        OwnerErrorBanner(message: problem) { Task { await reload() } }
                    }
                    // Open days here look bookable; this says they aren't.
                    if let menuIssue {
                        MenuIssueCard(issue: menuIssue)
                    }
                    if !typeSize.isAccessibilitySize {
                        grid(month)
                            .redacted(reason: loading && days.isEmpty ? .placeholder : [])
                    }
                    agenda(month)
                } else if let problem {
                    OwnerErrorBanner(message: problem) { Task { await reload() } }
                } else {
                    ProgressView().frame(maxWidth: .infinity, minHeight: 200)
                }
            }
            .padding(Theme.gutter)
        }
        .background(Theme.bg.ignoresSafeArea())
        .navigationTitle("Calendar")
        .refreshable { await reload() }
        .task(id: month) { await reload() }
        // Back from a day: what she did there (cancel, close) shows here.
        .onAppear { Task { await reload() } }
    }

    private func header(_ month: String) -> some View {
        HStack {
            Button {
                self.month = StudioDates.addingMonths(-1, to: month)
            } label: {
                Image(systemName: "chevron.left").frame(minWidth: 44, minHeight: 44)
            }
            .accessibilityLabel("Previous month")
            .accessibilityIdentifier("calendar.previousMonth")
            Spacer()
            Text(OwnerFormat.monthTitle(month))
                .font(.title3.weight(.semibold))
                .foregroundStyle(Theme.ink)
                .accessibilityAddTraits(.isHeader)
            Spacer()
            Button {
                self.month = StudioDates.addingMonths(1, to: month)
            } label: {
                Image(systemName: "chevron.right").frame(minWidth: 44, minHeight: 44)
            }
            .accessibilityLabel("Next month")
            .accessibilityIdentifier("calendar.nextMonth")
        }
    }

    private static let weekdays = ["M", "T", "W", "T", "F", "S", "S"]

    private func grid(_ month: String) -> some View {
        VStack(spacing: 6) {
            HStack(spacing: 4) {
                ForEach(Array(Self.weekdays.enumerated()), id: \.offset) { _, letter in
                    Text(letter)
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(Theme.secondary)
                        .frame(maxWidth: .infinity)
                }
            }
            .accessibilityHidden(true)
            ForEach(Array(StudioDates.weeks(of: month).enumerated()), id: \.offset) { _, week in
                HStack(spacing: 4) {
                    ForEach(Array(week.enumerated()), id: \.offset) { _, date in
                        if let date {
                            cell(date)
                        } else {
                            Color.clear.frame(maxWidth: .infinity, minHeight: 48)
                        }
                    }
                }
            }
        }
    }

    private func cell(_ date: String) -> some View {
        let day = days[date]
        let isToday = date == today
        let booking = day?.booking
        return NavigationLink(value: Destination.day(date: date)) {
            VStack(spacing: 2) {
                Text(String(Int(date.suffix(2)) ?? 0))
                    .font(.body.monospacedDigit().weight(isToday ? .bold : .regular))
                    .foregroundStyle(isToday ? Theme.onAccent : (day?.closed == true ? Theme.faint : Theme.ink))
                    .frame(width: 34, height: 34)
                    .background(Circle().fill(isToday ? Theme.accent : Color.clear))
                // A mark as well as a colour: booked is a dot, closed a slash.
                Group {
                    if day?.closed == true {
                        Image(systemName: "slash.circle").foregroundStyle(Theme.secondary)
                    } else if let booking, booking.status != .cancelled {
                        Image(systemName: "circle.fill").foregroundStyle(Theme.accent)
                    } else {
                        Color.clear
                    }
                }
                .font(.system(size: 8))
                .frame(height: 10)
            }
            .frame(maxWidth: .infinity, minHeight: 48)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(spokenCell(date, day: day, isToday: isToday))
        .accessibilityIdentifier("day.\(date)")
    }

    private func spokenCell(_ date: String, day: OwnerDay?, isToday: Bool) -> String {
        var parts = [OwnerFormat.spokenDate(date)]
        if day?.closed == true { parts.append("closed") }
        if let booking = day?.booking {
            parts.append("\(booking.clientName) at \(OwnerFormat.spokenTime(booking.startMinute)), \(OwnerDayState.statusLabel(booking))")
        } else if day?.closed != true {
            parts.append("open")
        }
        if isToday { parts.append("today") }
        return parts.joined(separator: ", ")
    }

    /// The month's booked and closed days; every day at accessibility sizes.
    @ViewBuilder
    private func agenda(_ month: String) -> some View {
        let all = StudioDates.dates(from: StudioDates.monthRange(month).first, through: StudioDates.monthRange(month).last)
        let shown = typeSize.isAccessibilitySize ? all : all.filter { days[$0]?.booking != nil || days[$0]?.closed == true }
        VStack(alignment: .leading, spacing: 8) {
            Text("This month")
                .font(.title3.weight(.semibold))
                .foregroundStyle(Theme.ink)
                .accessibilityAddTraits(.isHeader)
            if shown.isEmpty && !loading {
                Text("No bookings or days off this month.")
                    .font(.body)
                    .foregroundStyle(Theme.secondary)
            }
            ForEach(shown, id: \.self) { date in
                NavigationLink(value: Destination.day(date: date)) { agendaRow(date) }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("agenda.\(date)")
            }
        }
    }

    private func agendaRow(_ date: String) -> some View {
        let day = days[date]
        return HStack(alignment: .firstTextBaseline, spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text(OwnerFormat.date(date) + (date == today ? " · Today" : ""))
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(Theme.secondary)
                if let booking = day?.booking {
                    Text(OwnerDayState.summary(booking))
                        .font(.body.monospacedDigit())
                        .foregroundStyle(Theme.ink)
                    Text([OwnerDayState.statusLabel(booking), OwnerDayState.paymentLabel(booking, today: today ?? "")]
                        .compactMap { $0 }.joined(separator: " · "))
                        .font(.footnote)
                        .foregroundStyle(Theme.secondary)
                }
                if day?.closed == true {
                    Text(["Closed", day?.closedNote].compactMap { $0 }.joined(separator: " · "))
                        .font(.body)
                        .foregroundStyle(Theme.ink)
                } else if day?.booking == nil {
                    Text("Open").font(.body).foregroundStyle(Theme.ink)
                }
            }
            Spacer(minLength: 0)
            Image(systemName: "chevron.right")
                .font(.footnote)
                .foregroundStyle(Theme.faint)
                .accessibilityHidden(true)
        }
        .padding(12)
        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
        .background(Theme.card, in: RoundedRectangle(cornerRadius: Theme.controlRadius))
        .overlay(RoundedRectangle(cornerRadius: Theme.controlRadius).stroke(Theme.border, lineWidth: 1))
        .accessibilityElement(children: .combine)
    }

    private func reload() async {
        loading = true
        defer { loading = false }
        do {
            if today == nil || month == nil {
                // The server's today, so the dev clock and the grid agree.
                let serverToday = try await appState.api.ownerToday().date
                today = serverToday
                if month == nil { month = StudioDates.month(of: serverToday) }
            }
            guard let month else { return }
            let range = StudioDates.monthRange(month)
            let loaded = try await appState.api.ownerCalendarReply(from: range.first, to: range.last)
            // A quick month change may have moved on while this loaded.
            guard month == self.month else { return }
            days = Dictionary(loaded.days.map { ($0.date, $0) }, uniquingKeysWith: { _, new in new })
            menuIssue = loaded.menuIssue
            problem = nil
        } catch is CancellationError {
            return
        } catch {
            problem = OwnerError.message(for: error)
        }
    }
}
