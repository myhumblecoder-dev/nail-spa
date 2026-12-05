import EventKit
import EventKitUI
import SwiftUI

/// "Add to Calendar" for a booked visit (ux-design §4.4). The event has the
/// service, the studio name and the time, and never a location: the address
/// reaches a client only behind Show address, in its window, and never goes
/// into a calendar entry (ADR 0110). It is built from a Booking, which has no
/// address to give.
struct CalendarExport {
    let title: String
    let start: Date
    let end: Date
    let timeZone: TimeZone

    /// Nil if the booking's date isn't a studio date.
    init?(booking: Booking, studioName: String, calendar: StudioCalendar) {
        guard let midnight = calendar.date(from: booking.date),
              // Clock time on that date, not minutes after midnight: on a DST
              // change day those differ by an hour.
              let start = calendar.calendar.date(
                  bySettingHour: booking.startMinute / 60, minute: booking.startMinute % 60, second: 0, of: midnight
              ),
              let end = calendar.calendar.date(byAdding: .minute, value: booking.durationMinutes, to: start)
        else { return nil }
        self.title = "\(booking.serviceName) at \(studioName)"
        self.start = start
        self.end = end
        self.timeZone = calendar.calendar.timeZone
    }

    func event(in store: EKEventStore) -> EKEvent {
        let event = EKEvent(eventStore: store)
        event.title = title
        event.startDate = start
        event.endDate = end
        // Pinned to the studio's zone, so the visit is at the studio's 10:30
        // wherever the phone is.
        event.timeZone = timeZone
        return event
    }
}

extension CalendarExport: Identifiable {
    var id: Date { start }
}

/// The system "New Event" sheet, prefilled. Since iOS 17 it runs out of
/// process and needs no calendar permission: the person saves it themselves,
/// so the app never reads or writes their calendar.
struct AddToCalendarSheet: UIViewControllerRepresentable {
    let export: CalendarExport
    @Environment(\.dismiss) private var dismiss

    func makeUIViewController(context: Context) -> EKEventEditViewController {
        let store = EKEventStore()
        let controller = EKEventEditViewController()
        controller.eventStore = store
        controller.event = export.event(in: store)
        controller.editViewDelegate = context.coordinator
        return controller
    }

    func updateUIViewController(_ controller: EKEventEditViewController, context: Context) {}

    func makeCoordinator() -> Coordinator { Coordinator(dismiss: dismiss) }

    final class Coordinator: NSObject, EKEventEditViewDelegate {
        let dismiss: DismissAction
        init(dismiss: DismissAction) { self.dismiss = dismiss }

        func eventEditViewController(_ controller: EKEventEditViewController, didCompleteWith action: EKEventEditViewAction) {
            dismiss()
        }
    }
}
