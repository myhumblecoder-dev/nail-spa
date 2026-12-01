import SwiftUI

/// A visit as Yoyo sees it, with the actions it allows (Today and day
/// detail). The buttons come from `OwnerDayState.actions`; the server still
/// decides, and a refusal shows its message under the card.
struct OwnerBookingCard: View {
    @Environment(AppState.self) private var appState
    let booking: OwnerBooking
    /// The server's today (`OwnerToday.date`).
    let today: String
    var notesCount: Int?
    /// Called with the updated visit after a successful action.
    var onChange: (OwnerBooking) -> Void

    @State private var busy = false
    @State private var problem: String?
    @State private var confirmingCancel = false

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            VStack(alignment: .leading, spacing: 6) {
                Text(OwnerDayState.summary(booking))
                    .font(.headline.monospacedDigit())
                    .foregroundStyle(Theme.ink)
                    .accessibilityIdentifier("booking.summary")
                HStack(spacing: 8) {
                    StatusPill(text: OwnerDayState.statusLabel(booking), tone: tone(for: booking.status))
                        .accessibilityIdentifier("booking.status")
                    if let paid = OwnerDayState.paymentLabel(booking, today: today) {
                        StatusPill(text: paid, tone: paid == "Paid" ? Theme.success : Theme.warning)
                            .accessibilityIdentifier("booking.payment")
                    }
                }
                if let notesCount, notesCount > 0 {
                    Label(notesCount == 1 ? "1 private note" : "\(notesCount) private notes", systemImage: "note.text")
                        .font(.footnote)
                        .foregroundStyle(Theme.secondary)
                }
            }
            .accessibilityElement(children: .combine)
            .accessibilityLabel(OwnerDayState.spokenSummary(booking, today: today))
            .accessibilityIdentifier("booking.card")

            let actions = OwnerDayState.actions(for: booking, today: today)
            if !actions.isEmpty {
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 8) { buttons(actions) }
                    VStack(spacing: 8) { buttons(actions) }
                }
                .disabled(busy)
            }
            if let problem {
                Text(problem)
                    .font(.footnote)
                    .foregroundStyle(Theme.danger)
                    .accessibilityIdentifier("booking.problem")
            }
        }
        .padding(Theme.cardPadding)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.card, in: RoundedRectangle(cornerRadius: Theme.cardRadius))
        .overlay(RoundedRectangle(cornerRadius: Theme.cardRadius).stroke(Theme.border, lineWidth: 1))
        .confirmationDialog(
            "Cancel \(booking.clientName)'s visit on \(OwnerFormat.date(booking.date)) at \(OwnerFormat.time(booking.startMinute))?",
            isPresented: $confirmingCancel,
            titleVisibility: .visible
        ) {
            Button("Cancel visit", role: .destructive) { Task { await run(.cancel) } }
            Button("Keep it", role: .cancel) {}
        } message: {
            Text("We'll text \(booking.clientName) to let them know.")
        }
    }

    @ViewBuilder
    private func buttons(_ actions: [OwnerAction]) -> some View {
        ForEach(actions, id: \.self) { action in
            Button(role: action == .cancel ? .destructive : nil) {
                if action == .cancel { confirmingCancel = true } else { Task { await run(action) } }
            } label: {
                Text(OwnerDayState.title(action, for: booking))
                    .font(.subheadline.weight(.semibold))
                    .frame(maxWidth: .infinity, minHeight: 44)
            }
            .buttonStyle(.bordered)
            .tint(action == .cancel ? Theme.danger : Theme.accent)
            .accessibilityIdentifier("action.\(action.rawValue)")
        }
    }

    private func run(_ action: OwnerAction) async {
        busy = true
        defer { busy = false }
        do {
            let updated = try await appState.api.ownerBooking(booking.id, action)
            problem = nil
            onChange(updated)
        } catch {
            problem = OwnerError.message(for: error)
        }
    }

    private func tone(for status: BookingStatus) -> Color {
        switch status {
        case .booked: Theme.accentInk
        case .completed: Theme.success
        case .noShow, .cancelled: Theme.danger
        case .unknown: Theme.secondary
        }
    }
}

/// A word in a tinted capsule: state is never colour alone (ux §2.1).
struct StatusPill: View {
    let text: String
    let tone: Color

    var body: some View {
        Text(text)
            .font(.footnote.weight(.semibold))
            .foregroundStyle(tone)
            .padding(.horizontal, 8)
            .padding(.vertical, 3)
            .background(tone.opacity(0.12), in: Capsule())
    }
}

/// The error state of an owner screen (ux §5): a banner and Try again.
struct OwnerErrorBanner: View {
    let message: String
    let retry: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(message)
                .font(.body)
                .foregroundStyle(Theme.ink)
            Button("Try again", action: retry)
                .accessibilityIdentifier("retry")
        }
        .padding(Theme.cardPadding)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.accentWash, in: RoundedRectangle(cornerRadius: Theme.cardRadius))
    }
}

/// A titled card section on Today and day detail.
struct OwnerSection<Content: View>: View {
    let title: String
    @ViewBuilder var content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title)
                .font(.title3.weight(.semibold))
                .foregroundStyle(Theme.ink)
                .accessibilityAddTraits(.isHeader)
            content
        }
    }
}

/// Plain text in a card: empty and closed states.
struct OwnerNoteCard: View {
    let text: String
    var detail: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(text).font(.body).foregroundStyle(Theme.ink)
            if let detail {
                Text(detail).font(.footnote).foregroundStyle(Theme.secondary)
            }
        }
        .padding(Theme.cardPadding)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.card, in: RoundedRectangle(cornerRadius: Theme.cardRadius))
        .overlay(RoundedRectangle(cornerRadius: Theme.cardRadius).stroke(Theme.border, lineWidth: 1))
        .accessibilityElement(children: .combine)
    }
}
