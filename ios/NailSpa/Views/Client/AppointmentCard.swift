import SwiftUI

/// "Your next visit" (ux-design §3.3, §7): read by VoiceOver as one element.
/// Change, Cancel and Show address sit under it (VisitView). The card itself
/// never carries the address: it is fetched only behind Show address (ADR 0110).
struct AppointmentCard: View {
    let booking: Booking
    let calendar: StudioCalendar

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Your next visit")
                .font(.title3.weight(.semibold))
                .foregroundStyle(Theme.ink)
            Text("\(SlotFormatter.date(booking.date, in: calendar)), \(SlotFormatter.time(booking.startMinute))")
                .font(.headline.monospacedDigit())
                .foregroundStyle(Theme.ink)
            Text("\(booking.serviceName) · \(SlotFormatter.price(cents: booking.priceCents)) · \(booking.durationMinutes) min")
                .font(.body.monospacedDigit())
                .foregroundStyle(Theme.secondary)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(Theme.cardPadding)
        .background(Theme.card, in: RoundedRectangle(cornerRadius: Theme.cardRadius))
        .overlay(RoundedRectangle(cornerRadius: Theme.cardRadius).stroke(Theme.border, lineWidth: 1))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(SlotFormatter.appointmentLabel(booking, in: calendar))
        .accessibilityIdentifier("appointment.card")
    }
}

/// The skeleton shown while the visit loads (ux §5).
struct AppointmentCardPlaceholder: View {
    var body: some View {
        AppointmentCard(
            booking: Booking(
                id: "placeholder", date: "2025-12-04", startMinute: 630, serviceName: "Gel manicure",
                durationMinutes: 60, priceCents: 4500, status: .booked, paid: false, canPay: false, canChange: false
            ),
            calendar: StudioCalendar(timeZone: StudioCalendar.defaultZone)
        )
        .redacted(reason: .placeholder)
        .accessibilityLabel("Loading your visit")
        .accessibilityIdentifier("appointment.loading")
    }
}
