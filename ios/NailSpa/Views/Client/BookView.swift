import SwiftUI

/// Book a visit (ux-design §4.4): one sheet, day → time → service revealed in
/// turn, with a sticky summary and Book at the bottom. The server re-checks
/// everything on Book; its refusal messages are shown as written.
struct BookView: View {
    @State private var model: BookFlowModel
    let onMessageYoyo: () -> Void
    @Environment(\.dismiss) private var dismiss

    init(store: VisitStore, onMessageYoyo: @escaping () -> Void) {
        _model = State(initialValue: BookFlowModel(store: store))
        self.onMessageYoyo = onMessageYoyo
    }

    var body: some View {
        NavigationStack {
            content
                .background(Theme.bg.ignoresSafeArea())
                .navigationTitle("Book a visit")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Close") { dismiss() }
                            .accessibilityIdentifier("book.close")
                    }
                }
        }
        .task { await model.load() }
    }

    @ViewBuilder
    private var content: some View {
        switch model.screen {
        case .loading:
            ProgressView("Loading open days…")
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        case .failed:
            MessageScreen(title: "Couldn't load open days.", message: "Check your connection and try again.") {
                Button("Try again") { Task { await model.load() } }
                    .buttonStyle(PrimaryButtonStyle())
            }
        case .alreadyBooked(let booking):
            alreadyBooked(booking)
        case .paused(let message):
            ScrollView {
                PausedNotice(message: message, ownerName: model.ownerName, onMessage: onMessageYoyo)
                    .padding(Theme.gutter)
            }
        case .booked(let booking):
            booked(booking)
        case .choosing:
            choosing
        }
    }

    // MARK: Choosing

    private var choosing: some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: 24) {
                    if model.isFullyBooked {
                        fullyBooked
                    } else {
                        section("Pick a day") {
                            DayGridView(months: model.months, calendar: model.calendar, selected: model.draft.date) { model.tap($0) }
                            if let note = model.dayNote {
                                Text(note)
                                    .font(.footnote)
                                    .foregroundStyle(Theme.secondary)
                                    .accessibilityIdentifier("book.dayNote")
                            }
                        }
                    }
                    if model.draft.date != nil {
                        section("Pick a time") { times }.id(Step.time)
                    }
                    if model.draft.startMinute != nil {
                        section("Service") { servicePicker }.id(Step.service)
                    }
                }
                .padding(Theme.gutter)
            }
            .safeAreaInset(edge: .bottom) { summary }
            // Each step appears below the last; bring it into view so it
            // isn't left under the sticky summary.
            .onChange(of: model.draft.starts) { _, starts in
                guard !starts.isEmpty else { return }
                withAnimation { proxy.scrollTo(Step.time, anchor: .top) }
            }
            .onChange(of: model.draft.startMinute) { _, minute in
                guard minute != nil else { return }
                withAnimation { proxy.scrollTo(Step.service, anchor: .bottom) }
            }
            // The summary grows by a line once a service is picked.
            .onChange(of: model.draft.serviceId) { _, id in
                guard id != nil else { return }
                withAnimation { proxy.scrollTo(Step.service, anchor: .bottom) }
            }
        }
    }

    private enum Step: Hashable { case time, service }

    @ViewBuilder
    private var times: some View {
        if model.startsLoading {
            ProgressView().frame(maxWidth: .infinity, minHeight: 44)
        } else if model.startsFailed {
            Button("Couldn't load times. Try again") {
                if let date = model.draft.date { Task { await model.loadStarts(for: date) } }
            }
        } else {
            TimeChipsView(starts: model.draft.starts, selected: model.draft.startMinute) { model.selectTime($0) }
        }
    }

    /// A menu, not an inline list: ux §4.4 asks for the iOS dropdown. Items
    /// that don't fit the chosen start are disabled and say why.
    private var servicePicker: some View {
        let minute = model.draft.startMinute ?? 0
        return Menu {
            ForEach(model.services) { service in
                let fits = model.draft.fits(service.id, at: minute)
                Button {
                    model.selectService(service.id)
                } label: {
                    if service.id == model.draft.serviceId {
                        Label(SlotFormatter.serviceOption(service), systemImage: "checkmark")
                    } else {
                        Text(SlotFormatter.serviceOption(service, tooLongFor: fits ? nil : minute))
                    }
                }
                .disabled(!fits)
                .accessibilityLabel(
                    SlotFormatter.spokenServiceOption(service) + (fits ? "" : ", too long for this start time")
                )
            }
        } label: {
            HStack {
                Text(model.selectedService.map { SlotFormatter.serviceOption($0) } ?? "Choose a service")
                    .font(.body)
                    .foregroundStyle(model.selectedService == nil ? Theme.secondary : Theme.ink)
                    .multilineTextAlignment(.leading)
                Spacer()
                Image(systemName: "chevron.up.chevron.down")
                    .foregroundStyle(Theme.secondary)
                    .accessibilityHidden(true)
            }
            .padding(.horizontal, 12)
            .frame(maxWidth: .infinity, minHeight: 44)
            .background(Theme.card, in: RoundedRectangle(cornerRadius: Theme.controlRadius))
            .overlay(RoundedRectangle(cornerRadius: Theme.controlRadius).stroke(Theme.border, lineWidth: 1))
        }
        .accessibilityLabel(model.selectedService.map { "Service: " + SlotFormatter.spokenServiceOption($0) } ?? "Choose a service")
        .accessibilityIdentifier("book.service")
    }

    private var summary: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let message = model.message {
                Text(message)
                    .font(.body)
                    .foregroundStyle(Theme.accentInk)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(12)
                    .background(Theme.accentWash, in: RoundedRectangle(cornerRadius: Theme.controlRadius))
                    .accessibilityIdentifier("book.message")
            }
            if let date = model.draft.date {
                Text(summaryLine(date))
                    .font(.headline.monospacedDigit())
                    .foregroundStyle(Theme.ink)
                if let service = model.selectedService {
                    Text("\(service.name) · \(SlotFormatter.price(cents: service.priceCents))")
                        .font(.body.monospacedDigit())
                        .foregroundStyle(Theme.secondary)
                }
            }
            Button {
                Task { await model.book() }
            } label: {
                if model.isBooking { ProgressView().tint(Theme.onAccent) } else { Text("Book") }
            }
            .buttonStyle(PrimaryButtonStyle())
            .disabled(!model.draft.isComplete || model.isBooking)
            .accessibilityIdentifier("book.submit")
        }
        .padding(Theme.gutter)
        .background(Theme.card.ignoresSafeArea(edges: .bottom))
        .overlay(alignment: .top) { Theme.border.frame(height: 1) }
    }

    private func summaryLine(_ date: String) -> String {
        let day = SlotFormatter.date(date, in: model.calendar)
        guard let minute = model.draft.startMinute else { return day }
        return "\(day) · \(SlotFormatter.time(minute))"
    }

    private var fullyBooked: some View {
        VStack(alignment: .leading, spacing: 16) {
            let weeks = max(1, (model.studio?.bookingWindowDays ?? 28) / 7)
            Text("\(model.ownerName)'s fully booked for the next \(weeks) weeks. New days open each morning.")
                .font(.body)
                .foregroundStyle(Theme.ink)
            Button("Message \(model.ownerName)", action: onMessageYoyo)
                .buttonStyle(SecondaryButtonStyle())
        }
    }

    // MARK: Other states

    private func alreadyBooked(_ booking: Booking) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                AppointmentCard(booking: booking, calendar: model.calendar)
                Text("You can have one visit booked at a time.")
                    .font(.body)
                    .foregroundStyle(Theme.ink)
                    .accessibilityIdentifier("book.oneAtATime")
                // Change lives on the appointment card (S9.7); this goes back there.
                Button("Change my visit") { dismiss() }
                    .buttonStyle(SecondaryButtonStyle())
                    .accessibilityIdentifier("book.changeMyVisit")
            }
            .padding(Theme.gutter)
        }
    }

    private func booked(_ booking: Booking) -> some View {
        MessageScreen(
            symbol: "checkmark.circle",
            title: SlotFormatter.bookedMessage(date: booking.date, startMinute: booking.startMinute, in: model.calendar),
            message: "\(booking.serviceName) · \(SlotFormatter.price(cents: booking.priceCents)) · \(booking.durationMinutes) min"
        ) {
            Button("Done") { dismiss() }
                .buttonStyle(PrimaryButtonStyle())
                .accessibilityIdentifier("book.done")
        }
    }

    private func section<Content: View>(_ title: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(title)
                .font(.title3.weight(.semibold))
                .foregroundStyle(Theme.ink)
                .accessibilityAddTraits(.isHeader)
            content()
        }
    }
}
