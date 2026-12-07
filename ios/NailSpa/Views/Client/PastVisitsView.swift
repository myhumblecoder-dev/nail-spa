import SwiftUI

/// Past visits on My appointment: date, service, price and a Paid/Unpaid
/// word (ux-design §3.3). The server sends the most recent ones, newest first.
/// A visit Yoyo marked completed on its own day keeps Show address until the
/// day ends, here as on the upcoming card (ux-design §4.11).
struct PastVisitsView: View {
    let visits: [Booking]
    let calendar: StudioCalendar
    let ownerName: String
    let onMessageOwner: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Past visits")
                .font(.title3.weight(.semibold))
                .foregroundStyle(Theme.ink)
                .accessibilityAddTraits(.isHeader)
                .accessibilityIdentifier("past.header")
            if visits.isEmpty {
                Text("Your past visits will show here.")
                    .font(.footnote)
                    .foregroundStyle(Theme.secondary)
            } else {
                VStack(spacing: 0) {
                    ForEach(visits) { visit in
                        row(visit)
                        if visit.canShowAddress {
                            ShowAddressView(booking: visit, ownerName: ownerName, onMessageOwner: onMessageOwner)
                                .padding(.bottom, 12)
                        }
                        if visit.id != visits.last?.id {
                            Theme.border.frame(height: 1)
                        }
                    }
                }
                .padding(.horizontal, Theme.cardPadding)
                .background(Theme.card, in: RoundedRectangle(cornerRadius: Theme.cardRadius))
                .overlay(RoundedRectangle(cornerRadius: Theme.cardRadius).stroke(Theme.border, lineWidth: 1))
            }
        }
    }

    private func row(_ visit: Booking) -> some View {
        let word = PastVisitWord.for(visit)
        return HStack(alignment: .firstTextBaseline, spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text(SlotFormatter.date(visit.date, in: calendar))
                    .font(.body.monospacedDigit())
                    .foregroundStyle(Theme.ink)
                Text("\(visit.serviceName) · \(SlotFormatter.price(cents: visit.priceCents))")
                    .font(.footnote.monospacedDigit())
                    .foregroundStyle(Theme.secondary)
            }
            Spacer(minLength: 8)
            Text(word)
                .font(.footnote.weight(.semibold))
                .foregroundStyle(color(for: visit))
        }
        .padding(.vertical, 12)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(
            "\(SlotFormatter.spokenDate(visit.date, in: calendar)), \(visit.serviceName), "
                + "\(SlotFormatter.spokenPrice(cents: visit.priceCents)), \(word)"
        )
        .accessibilityIdentifier("past.\(visit.id)")
    }

    private func color(for visit: Booking) -> Color {
        switch visit.status {
        case .cancelled, .noShow: Theme.secondary
        default: visit.paid ? Theme.success : Theme.warning
        }
    }
}
