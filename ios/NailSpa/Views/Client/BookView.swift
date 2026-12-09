import SwiftUI

/// Book a visit (ux-design §4.4): one sheet, day → time → service revealed in
/// turn, with a sticky summary and Book at the bottom. The server re-checks
/// everything on Book; its refusal messages are shown as written.
///
/// Change (ux-design §4.5) is the same sheet with `changing`: prefilled with
/// the visit, its own slot counted as open, and **Move my visit**.
struct BookView: View {
    @State private var model: BookFlowModel
    /// The month page of the day grid; its header is pinned separately.
    @State private var page = 0
    @State private var addingToCalendar: CalendarExport?
    let onMessageYoyo: () -> Void
    @Environment(\.dismiss) private var dismiss

    /// `onNewBooking` runs once the server has accepted a new booking (not a
    /// move): the first-booking notification ask (ADR 0110 Q8).
    init(
        store: VisitStore, changing: Booking? = nil,
        onNewBooking: @escaping @MainActor () -> Void, onMessageYoyo: @escaping () -> Void
    ) {
        _model = State(initialValue: BookFlowModel(store: store, changing: changing, onNewBooking: onNewBooking))
        self.onMessageYoyo = onMessageYoyo
    }

    var body: some View {
        NavigationStack {
            content
                .background(Theme.bg.ignoresSafeArea())
                .navigationTitle(model.changing == nil ? "Book a visit" : "Change your visit")
                .navigationBarTitleDisplayMode(.inline)
                // A solid bar: content scrolled up must not show through it.
                .toolbarBackground(Theme.bg, for: .navigationBar)
                .toolbarBackground(.visible, for: .navigationBar)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Close") { dismiss() }
                            .accessibilityIdentifier("book.close")
                    }
                }
        }
        .task { await model.load() }
        .sheet(item: $addingToCalendar) { AddToCalendarSheet(export: $0).ignoresSafeArea() }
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
                // The month heading is pinned: when the later steps scroll the
                // weeks up, which month they belong to (and its arrows) stays put.
                LazyVStack(alignment: .leading, spacing: 24, pinnedViews: [.sectionHeaders]) {
                    if let text = model.closedWindowText {
                        closedWindow(text)
                    } else {
                        Section {
                            DayGridView(
                                months: model.months, page: page, calendar: model.calendar, selected: model.draft.date
                            ) { model.tap($0) }
                            if let note = model.dayNote {
                                Text(note)
                                    .font(.footnote)
                                    .foregroundStyle(Theme.secondary)
                                    .accessibilityIdentifier("book.dayNote")
                            }
                        } header: {
                            VStack(alignment: .leading, spacing: 12) {
                                stepTitle("Pick a day")
                                DayGridHeader(months: model.months, page: $page)
                            }
                            .padding(.vertical, 8)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            // Opaque edge to edge (past the gutter), with a
                            // hairline, so weeks scrolled up vanish beneath it
                            // rather than peeking out half-cut.
                            .background(Theme.bg.padding(.horizontal, -Theme.gutter))
                            .overlay(alignment: .bottom) {
                                Theme.border.frame(height: 1).padding(.horizontal, -Theme.gutter)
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
                .padding(.horizontal, Theme.gutter)
                .padding(.bottom, Theme.gutter)
            }
            .safeAreaInset(edge: .bottom) { summary }
            .onChange(of: model.months.count) { _, count in
                if page >= count { page = max(0, count - 1) }
            }
            .onChange(of: model.draft.date) { showSelectedMonth() }
            // Each step appears below the last; bring it into view so it
            // isn't left under the sticky summary.
            .onChange(of: model.draft.starts) { _, starts in
                guard !starts.isEmpty, model.followsSteps else { return }
                withAnimation { proxy.scrollTo(Step.time, anchor: .bottom) }
            }
            .onChange(of: model.draft.startMinute) { _, minute in
                guard minute != nil, model.followsSteps else { return }
                withAnimation { proxy.scrollTo(Step.service, anchor: .bottom) }
            }
            // The summary grows by a line once a service is picked.
            .onChange(of: model.draft.serviceId) { _, id in
                guard id != nil, model.followsSteps else { return }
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
                // The checkmark is drawn, not spoken, so the chosen item says so.
                .accessibilityLabel(
                    SlotFormatter.spokenServiceOption(service) + (fits ? "" : ", too long for this start time")
                )
                .accessibilityValue(service.id == model.draft.serviceId ? "selected" : "")
                .accessibilityAddTraits(service.id == model.draft.serviceId ? .isSelected : [])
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
                if model.isBooking { ProgressView().tint(Theme.onAccent) } else { Text(model.submitTitle) }
            }
            .buttonStyle(PrimaryButtonStyle())
            .disabled(!model.canSubmit)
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

    /// Fully booked, or not taking bookings at all (#197): either way no day
    /// to pick, and a way to ask her.
    private func closedWindow(_ text: String) -> some View {
        VStack(alignment: .leading, spacing: 16) {
            Text(text)
                .font(.body)
                .foregroundStyle(Theme.ink)
                .accessibilityIdentifier("book.closedWindow")
            Button("Message \(model.ownerName)", action: onMessageYoyo)
                .buttonStyle(SecondaryButtonStyle())
                .accessibilityIdentifier("book.messageOwner")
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
            title: model.doneTitle(for: booking),
            message: "\(booking.serviceName) · \(SlotFormatter.price(cents: booking.priceCents)) · \(booking.durationMinutes) min"
        ) {
            VStack(spacing: 12) {
                if let export = CalendarExport(
                    booking: booking, studioName: model.studio?.studioName ?? "Yoyo's", calendar: model.calendar
                ) {
                    Button {
                        addingToCalendar = export
                    } label: {
                        Label("Add to Calendar", systemImage: "calendar.badge.plus")
                    }
                    .buttonStyle(SecondaryButtonStyle())
                    .accessibilityIdentifier("book.addToCalendar")
                }
                Button("Done") { dismiss() }
                    .buttonStyle(PrimaryButtonStyle())
                    .accessibilityIdentifier("book.done")
            }
        }
    }

    /// Changing: open on the month of the visit being moved, not today's.
    private func showSelectedMonth() {
        guard let date = model.draft.date,
              let index = model.months.firstIndex(where: { date.hasPrefix($0.id) }) else { return }
        page = index
    }

    private func section<Content: View>(_ title: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            stepTitle(title)
            content()
        }
    }

    private func stepTitle(_ title: String) -> some View {
        Text(title)
            .font(.title3.weight(.semibold))
            .foregroundStyle(Theme.ink)
            .accessibilityAddTraits(.isHeader)
    }
}
