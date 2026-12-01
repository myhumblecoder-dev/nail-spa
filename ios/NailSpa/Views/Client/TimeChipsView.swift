import SwiftUI

/// Pick a time (ux-design §4.4): the server's start times for the day, each
/// one a chip. At accessibility sizes the chips go two, then one, per row
/// (ux §7).
struct TimeChipsView: View {
    let starts: [StartTime]
    let selected: Int?
    let onSelect: (Int) -> Void

    @Environment(\.dynamicTypeSize) private var typeSize
    @ScaledMetric(relativeTo: .body) private var chipWidth: CGFloat = 88

    private var columns: [GridItem] {
        if typeSize >= .accessibility3 { return [GridItem(.flexible())] }
        if typeSize.isAccessibilitySize { return Array(repeating: GridItem(.flexible(), spacing: 8), count: 2) }
        return [GridItem(.adaptive(minimum: chipWidth), spacing: 8)]
    }

    var body: some View {
        LazyVGrid(columns: columns, spacing: 8) {
            ForEach(starts, id: \.minute) { start in
                let isSelected = start.minute == selected
                Button { onSelect(start.minute) } label: {
                    Text(SlotFormatter.time(start.minute))
                        .font(.body.monospacedDigit())
                        .foregroundStyle(isSelected ? Theme.accentInk : Theme.ink)
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .background(isSelected ? Theme.accentWash : Theme.card, in: RoundedRectangle(cornerRadius: Theme.controlRadius))
                        .overlay(
                            RoundedRectangle(cornerRadius: Theme.controlRadius)
                                .stroke(isSelected ? Theme.accent : Theme.border, lineWidth: isSelected ? 2 : 1)
                        )
                }
                .buttonStyle(.plain)
                .accessibilityLabel("\(SlotFormatter.spokenTime(start.minute)), available")
                .accessibilityAddTraits(isSelected ? .isSelected : [])
                .accessibilityIdentifier("time.\(start.minute)")
            }
        }
    }
}
