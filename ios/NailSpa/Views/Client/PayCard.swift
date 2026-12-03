import SwiftUI

/// "Pay Yoyo on Venmo" (ux-design §4.9): shown while the server says the
/// visit is owed (`canPay`: it has ended or Yoyo marked it completed, and it
/// isn't paid). Yoyo marks it paid; the app never learns how it was paid.
struct PayCard: View {
    let booking: Booking
    let studio: Studio?
    let calendar: StudioCalendar
    @Environment(\.openURL) private var openURL

    private var ownerName: String { studio?.ownerName ?? "Yoyo" }
    private var link: VenmoLink? {
        VenmoLink(handle: studio?.venmoHandle, priceCents: booking.priceCents, date: booking.date, calendar: calendar)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(PayCopy.thanks(priceCents: booking.priceCents))
                .font(.headline.monospacedDigit())
                .foregroundStyle(Theme.ink)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("pay.thanks")
            Text("\(SlotFormatter.date(booking.date, in: calendar)) · \(booking.serviceName)")
                .font(.footnote)
                .foregroundStyle(Theme.secondary)
            if let link {
                Button(PayCopy.button(ownerName: ownerName)) { open(link) }
                    .buttonStyle(PrimaryButtonStyle())
                    .accessibilityIdentifier("pay.venmo")
            }
            Text(PayCopy.otherWay(ownerName: ownerName))
                .font(.footnote)
                .foregroundStyle(Theme.secondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(Theme.cardPadding)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.card, in: RoundedRectangle(cornerRadius: Theme.cardRadius))
        .overlay(RoundedRectangle(cornerRadius: Theme.cardRadius).stroke(Theme.border, lineWidth: 1))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("pay.card")
    }

    /// The Venmo app if it's installed, else the handle's page in Safari.
    /// Tried rather than asked (`canOpenURL`), so Info.plist needn't declare
    /// the venmo scheme.
    private func open(_ link: VenmoLink) {
        openURL(link.app) { opened in
            if !opened { openURL(link.web) }
        }
    }
}
