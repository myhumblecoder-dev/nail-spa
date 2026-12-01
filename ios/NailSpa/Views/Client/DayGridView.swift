import SwiftUI

/// The month title, arrows and weekday initials. Separate from the grid so
/// the Book sheet can pin it while the time and service steps scroll up
/// beneath it. Shows nothing at accessibility sizes (the list needs no month).
struct DayGridHeader: View {
    let months: [CalendarMonth]
    @Binding var page: Int

    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        if !typeSize.isAccessibilitySize, months.indices.contains(page) {
            VStack(spacing: 8) {
                HStack {
                    Text(months[page].title)
                        .font(.headline)
                        .foregroundStyle(Theme.ink)
                        .accessibilityAddTraits(.isHeader)
                    Spacer()
                    // Arrows only when the window spans another month (ux §4.4).
                    if months.count > 1 {
                        Button { page -= 1 } label: { Image(systemName: "chevron.left").frame(minWidth: 44, minHeight: 44) }
                            .disabled(page == 0)
                            .accessibilityLabel("Previous month")
                            .accessibilityIdentifier("calendar.previous")
                        Button { page += 1 } label: { Image(systemName: "chevron.right").frame(minWidth: 44, minHeight: 44) }
                            .disabled(page >= months.count - 1)
                            .accessibilityLabel("Next month")
                            .accessibilityIdentifier("calendar.next")
                    }
                }
                HStack(spacing: 4) {
                    ForEach(Array(["M", "T", "W", "T", "F", "S", "S"].enumerated()), id: \.offset) { _, initial in
                        Text(initial)
                            .font(.footnote)
                            .foregroundStyle(Theme.secondary)
                            .frame(maxWidth: .infinity)
                    }
                }
                .accessibilityHidden(true)
            }
        }
    }
}

/// Pick a day (ux-design §4.4): the weeks of one month page, tomorrow to the
/// window end. Closed and taken days are dimmed, announced with their state,
/// and say why when tapped. At accessibility text sizes the grid becomes a
/// list of open days (ux §7).
struct DayGridView: View {
    let months: [CalendarMonth]
    let page: Int
    let calendar: StudioCalendar
    let selected: String?
    let onTap: (DayCell) -> Void

    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        if typeSize.isAccessibilitySize {
            list
        } else {
            grid
        }
    }

    private var grid: some View {
        VStack(spacing: 8) {
            if months.indices.contains(page) {
                ForEach(Array(months[page].weeks.enumerated()), id: \.offset) { _, week in
                    HStack(spacing: 4) {
                        ForEach(0..<7, id: \.self) { index in
                            if let cell = week[index] {
                                DayCellView(cell: cell, calendar: calendar, isSelected: cell.date == selected) { onTap(cell) }
                            } else {
                                Color.clear.frame(maxWidth: .infinity, minHeight: 44)
                                    .accessibilityHidden(true)
                            }
                        }
                    }
                }
            }
        }
    }

    /// Open days only, as "Thu 4 Dec": the label already says it's open.
    private var list: some View {
        let open = months.flatMap(\.weeks).flatMap { $0 }.compactMap { $0 }.filter { $0.kind == .bookable }
        return VStack(alignment: .leading, spacing: 8) {
            ForEach(open, id: \.date) { cell in
                let isSelected = cell.date == selected
                Button { onTap(cell) } label: {
                    Text(SlotFormatter.date(cell.date, in: calendar))
                        .font(.body)
                        .foregroundStyle(isSelected ? Theme.onAccent : Theme.ink)
                        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                        .padding(.horizontal, 12)
                        .background(isSelected ? Theme.accent : Theme.card, in: RoundedRectangle(cornerRadius: Theme.controlRadius))
                }
                .accessibilityLabel(DayCellView.label(cell, calendar: calendar, isSelected: isSelected))
                .accessibilityAddTraits(isSelected ? .isSelected : [])
                .accessibilityIdentifier("day.\(cell.date)")
            }
        }
    }
}

/// One day: a 44pt circle (ux §2.3, §7).
struct DayCellView: View {
    let cell: DayCell
    let calendar: StudioCalendar
    let isSelected: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            VStack(spacing: 0) {
                Text("\(cell.day)")
                    .font(.body.monospacedDigit())
                    .strikethrough(cell.kind == .closed || cell.kind == .taken, color: Theme.faint)
                if cell.kind == .today {
                    Text("today").font(.caption2)
                }
            }
            .foregroundStyle(foreground)
            .frame(maxWidth: .infinity, minHeight: 44)
            // The whole 44pt square takes the tap, not just the digits.
            .contentShape(Rectangle())
            .background {
                Circle()
                    .fill(isSelected ? Theme.accent : Color.clear)
                    .frame(width: 44, height: 44)
            }
        }
        .buttonStyle(.plain)
        // A dimmed day stays tappable so it can say why it can't be booked.
        .disabled(cell.kind == .unavailable)
        .accessibilityLabel(Self.label(cell, calendar: calendar, isSelected: isSelected))
        .accessibilityHint(hint)
        .accessibilityAddTraits(isSelected ? .isSelected : [])
        .accessibilityIdentifier("day.\(cell.date)")
    }

    private var foreground: Color {
        if isSelected { return Theme.onAccent }
        return cell.kind == .bookable ? Theme.ink : Theme.faint
    }

    private var hint: String {
        switch cell.kind {
        case .today: "Not bookable today"
        case .closed, .taken: "Not bookable"
        default: ""
        }
    }

    /// ux §7: "Thursday 4 December, open" / closed / taken / selected; today
    /// says so. Closed and taken days are announced, not hidden.
    static func label(_ cell: DayCell, calendar: StudioCalendar, isSelected: Bool) -> String {
        let day = SlotFormatter.spokenDate(cell.date, in: calendar)
        let state: String = switch cell.kind {
        case .bookable: isSelected ? "selected" : "open"
        case .closed: "closed"
        case .taken: "taken"
        case .today: "today"
        case .unavailable: "not bookable"
        }
        return "\(day), \(state)"
    }
}
